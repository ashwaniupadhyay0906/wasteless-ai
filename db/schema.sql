-- WasteLess AI — database schema (SQLite dialect, used by the running app)
-- A PostgreSQL version of the same schema is in db/schema.postgres.sql

PRAGMA foreign_keys = ON;

-- Organisations: food providers (restaurant, canteen, hotel, vendor) and
-- redistribution partners (ngo, shelter, volunteer group)
CREATE TABLE IF NOT EXISTS organizations (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT    NOT NULL,
  kind            TEXT    NOT NULL CHECK (kind IN ('provider','partner')),
  org_type        TEXT    NOT NULL,              -- restaurant | canteen | hotel | vendor | ngo | shelter | volunteer_group
  address         TEXT,
  city            TEXT,
  lat             REAL,
  lng             REAL,
  phone           TEXT,
  capacity_meals  INTEGER DEFAULT 0,             -- partners: meals they can take per day
  veg_only        INTEGER NOT NULL DEFAULT 0,     -- partners: accept vegetarian food only
  fl_opt_in       INTEGER NOT NULL DEFAULT 1,     -- providers: take part in federated learning
  verified        INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT    NOT NULL,
  email           TEXT    NOT NULL UNIQUE,
  password_hash   TEXT    NOT NULL,
  role            TEXT    NOT NULL CHECK (role IN ('admin','provider','ngo')),
  status          TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','suspended')),
  org_id          INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  org_role        TEXT    NOT NULL DEFAULT 'manager' CHECK (org_role IN ('manager','staff','volunteer')),
  admin_role      TEXT,                          -- super | verifier | moderator | content | analyst | country_admin | city_admin | inspector | marketing
  lang            TEXT    NOT NULL DEFAULT 'en',      -- en | hi | hinglish | any language added by the admin
  theme           TEXT    NOT NULL DEFAULT 'system',
  totp_secret     TEXT,                          -- base32, set when 2FA is turned on
  totp_enabled    INTEGER NOT NULL DEFAULT 0,
  recovery_codes  TEXT,                          -- JSON array of sha256 hashes
  failed_logins   INTEGER NOT NULL DEFAULT 0,
  locked_until    TEXT,
  last_login_at   TEXT,
  created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Menu items a provider prepares every day
CREATE TABLE IF NOT EXISTS food_items (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id             INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name               TEXT    NOT NULL,
  category           TEXT,                       -- main | side | bread | rice | dessert | beverage | snack
  unit               TEXT    NOT NULL DEFAULT 'meals',
  shelf_life_hours   INTEGER NOT NULL DEFAULT 6,
  meal_slot          TEXT    NOT NULL DEFAULT 'all_day',   -- breakfast | lunch | dinner | snacks | all_day
  is_veg             INTEGER NOT NULL DEFAULT 1,
  active             INTEGER NOT NULL DEFAULT 1,
  created_at         TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (org_id, name)
);

-- Daily record per item: the training data for forecasting
CREATE TABLE IF NOT EXISTS daily_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id        INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  item_id       INTEGER NOT NULL REFERENCES food_items(id) ON DELETE CASCADE,
  log_date      TEXT    NOT NULL,                -- YYYY-MM-DD
  prepared      REAL    NOT NULL CHECK (prepared >= 0),
  sold          REAL    NOT NULL CHECK (sold >= 0),
  wasted        REAL    NOT NULL DEFAULT 0 CHECK (wasted >= 0),
  ran_out       INTEGER NOT NULL DEFAULT 0,      -- food finished before service ended
  unmet         REAL    NOT NULL DEFAULT 0,      -- estimated portions asked for after it ran out
  special_event INTEGER NOT NULL DEFAULT 0,      -- festival / exam / holiday flag
  waste_reason  TEXT,                            -- over_prepared | spoiled | plate_waste | storage | other
  notes         TEXT,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (item_id, log_date)
);

-- Stored forecasts (one row per item per target date, latest model wins)
CREATE TABLE IF NOT EXISTS forecasts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id           INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  item_id          INTEGER NOT NULL REFERENCES food_items(id) ON DELETE CASCADE,
  target_date      TEXT    NOT NULL,
  predicted_demand REAL    NOT NULL,
  recommended_prep REAL    NOT NULL,
  waste_risk       REAL    NOT NULL,             -- probability 0..1
  risk_level       TEXT    NOT NULL,             -- low | medium | high
  model_id         INTEGER REFERENCES ml_models(id) ON DELETE SET NULL,
  created_at       TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (item_id, target_date)
);

CREATE TABLE IF NOT EXISTS surplus_listings (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id          INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  item_id         INTEGER REFERENCES food_items(id) ON DELETE SET NULL,
  title           TEXT    NOT NULL,
  description     TEXT,
  quantity        REAL    NOT NULL CHECK (quantity > 0),
  unit            TEXT    NOT NULL DEFAULT 'meals',
  meals_estimate  INTEGER NOT NULL DEFAULT 0,
  is_veg          INTEGER NOT NULL DEFAULT 1,
  best_before     TEXT    NOT NULL,              -- ISO datetime
  pickup_start    TEXT,
  pickup_end      TEXT,
  status          TEXT    NOT NULL DEFAULT 'open'
                  CHECK (status IN ('open','reserved','picked_up','delivered','expired','cancelled')),
  created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS volunteers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,
  phone       TEXT,
  vehicle     TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS pickup_requests (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id       INTEGER NOT NULL REFERENCES surplus_listings(id) ON DELETE CASCADE,
  partner_org_id   INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  requested_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status           TEXT    NOT NULL DEFAULT 'requested'
                   CHECK (status IN ('requested','accepted','rejected','picked_up','delivered','cancelled')),
  match_score      REAL,
  distance_km      REAL,
  meals_delivered  INTEGER,
  volunteer_id     INTEGER REFERENCES volunteers(id) ON DELETE SET NULL,
  vol_lat          REAL,
  vol_lng          REAL,
  vol_loc_at       TEXT,
  note             TEXT,
  requested_at     TEXT    NOT NULL DEFAULT (datetime('now')),
  accepted_at      TEXT,
  picked_up_at     TEXT,
  delivered_at     TEXT,
  UNIQUE (listing_id, partner_org_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER REFERENCES users(id) ON DELETE CASCADE,
  org_id      INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL,
  message     TEXT    NOT NULL,
  is_read     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS stories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT    NOT NULL,
  body        TEXT    NOT NULL,
  org_id      INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  author_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status      TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','published','rejected')),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contact_messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  email       TEXT    NOT NULL,
  subject     TEXT,
  message     TEXT    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'new' CHECK (status IN ('new','read','resolved')),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ml_models (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  mode        TEXT    NOT NULL CHECK (mode IN ('centralized','federated')),
  version     TEXT    NOT NULL,
  weights     TEXT    NOT NULL,                  -- JSON array
  sigma       REAL    NOT NULL,                  -- residual std (relative)
  metrics     TEXT    NOT NULL,                  -- JSON: mae, mape, baseline_mae ...
  is_active   INTEGER NOT NULL DEFAULT 0,
  trained_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fl_rounds (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  model_id    INTEGER NOT NULL REFERENCES ml_models(id) ON DELETE CASCADE,
  round_no    INTEGER NOT NULL,
  clients     INTEGER NOT NULL,
  samples     INTEGER NOT NULL,
  train_loss  REAL    NOT NULL,
  val_mae     REAL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action      TEXT    NOT NULL,
  entity      TEXT,
  entity_id   INTEGER,
  details     TEXT,
  ip          TEXT,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- ===================== added in WAI v.1.00 =====================

-- Special days that change demand (festival, exam, holiday) — used by the forecast
CREATE TABLE IF NOT EXISTS org_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_date  TEXT    NOT NULL,
  name        TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (org_id, event_date)
);

-- Raw material / cooked batches with expiry
CREATE TABLE IF NOT EXISTS inventory_batches (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,
  kind        TEXT    NOT NULL DEFAULT 'raw' CHECK (kind IN ('raw','cooked')),
  quantity    REAL    NOT NULL CHECK (quantity >= 0),
  unit        TEXT    NOT NULL DEFAULT 'kg',
  expiry_at   TEXT    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','used','donated','discarded')),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Where delivered food went
CREATE TABLE IF NOT EXISTS distributions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id     INTEGER NOT NULL REFERENCES pickup_requests(id) ON DELETE CASCADE,
  place          TEXT    NOT NULL,
  group_type     TEXT    NOT NULL,              -- shelter | slum | old_age_home | orphanage | street | other
  people_served  INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Food condition recorded by the partner at pickup
CREATE TABLE IF NOT EXISTS safety_checks (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id     INTEGER NOT NULL UNIQUE REFERENCES pickup_requests(id) ON DELETE CASCADE,
  condition_ok   INTEGER NOT NULL,
  packaging_ok   INTEGER NOT NULL,
  temperature_ok INTEGER NOT NULL,
  notes          TEXT,
  checked_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Partner's rating of a provider after delivery
CREATE TABLE IF NOT EXISTS ratings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id  INTEGER NOT NULL UNIQUE REFERENCES pickup_requests(id) ON DELETE CASCADE,
  rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment     TEXT,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Complaints and food-safety incidents
CREATE TABLE IF NOT EXISTS complaints (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  from_org_id     INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  against_org_id  INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  request_id      INTEGER REFERENCES pickup_requests(id) ON DELETE SET NULL,
  kind            TEXT    NOT NULL,             -- food_safety | no_show | late | behaviour | other
  description     TEXT    NOT NULL,
  status          TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','resolved','dismissed')),
  resolution      TEXT,
  created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  resolved_at     TEXT
);

-- Uploaded files (images, documents)
CREATE TABLE IF NOT EXISTS media (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  filename    TEXT    NOT NULL,
  path        TEXT    NOT NULL UNIQUE,
  mime        TEXT    NOT NULL,
  size        INTEGER NOT NULL,
  purpose     TEXT    NOT NULL DEFAULT 'site', -- site | document
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Verification documents (FSSAI licence, NGO registration …)
CREATE TABLE IF NOT EXISTS org_documents (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  doc_type    TEXT    NOT NULL,
  media_id    INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  status      TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  review_note TEXT,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Website content managed from the admin panel (CMS). value is JSON.
CREATE TABLE IF NOT EXISTS site_content (
  key         TEXT    PRIMARY KEY,
  value       TEXT    NOT NULL,
  updated_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS slides (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  image       TEXT    NOT NULL,
  caption     TEXT    NOT NULL DEFAULT '',
  i18n        TEXT,                              -- JSON {hi:'…', hinglish:'…'}
  alt         TEXT    NOT NULL DEFAULT '',       -- v1.07: description for screen readers
  focus       TEXT    NOT NULL DEFAULT 'center', -- v1.07: which part of the photo stays visible on phones
  original_image TEXT,                           -- v1.09: the photo before text was removed (for Restore original)
  sort_order  INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS faqs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  question    TEXT    NOT NULL,
  answer      TEXT    NOT NULL,
  i18n        TEXT,                              -- JSON {hi:{question,answer}, hinglish:{...}}
  sort_order  INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Platform settings (matching weights, auto-retrain …). value is JSON.
CREATE TABLE IF NOT EXISTS settings (
  key         TEXT    PRIMARY KEY,
  value       TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS announcements (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  audience    TEXT    NOT NULL CHECK (audience IN ('all','provider','ngo')),
  message     TEXT    NOT NULL,
  sent_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  recipients  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Software updates / changelog. version like '1.00'
CREATE TABLE IF NOT EXISTS releases (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  version       TEXT    NOT NULL UNIQUE,
  title         TEXT    NOT NULL,
  items         TEXT    NOT NULL,              -- JSON [{type:new|improved|fixed|security, area, text}]
  status        TEXT    NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published')),
  source        TEXT    NOT NULL DEFAULT 'admin' CHECK (source IN ('system','admin')),
  released_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT,
  status      TEXT    NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','link_issued','used','expired')),
  expires_at  TEXT,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- ===================== added in WAI v.1.01 =====================

-- Browser sessions (HttpOnly cookie) — lets users see and end their sessions
CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT    PRIMARY KEY,               -- sha256 of the cookie value
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf        TEXT    NOT NULL,
  ip          TEXT,
  user_agent  TEXT,
  location    TEXT,                       -- v1.24
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  last_seen   TEXT    NOT NULL DEFAULT (datetime('now')),
  expires_at  TEXT    NOT NULL
);

-- Platform-wide holidays (feed every kitchen's forecast)
CREATE TABLE IF NOT EXISTS holidays (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  holiday_date TEXT   NOT NULL UNIQUE,
  name        TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Daily weather per location cell (~11 km), from Open-Meteo
CREATE TABLE IF NOT EXISTS weather_daily (
  cell        TEXT    NOT NULL,                  -- 'lat,lng' rounded to 0.1°
  day         TEXT    NOT NULL,
  temp_max    REAL,
  rain_mm     REAL,
  fetched_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (cell, day)
);

-- Ingredients per portion of a menu item
CREATE TABLE IF NOT EXISTS recipe_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id     INTEGER NOT NULL REFERENCES food_items(id) ON DELETE CASCADE,
  ingredient  TEXT    NOT NULL,
  qty         REAL    NOT NULL CHECK (qty > 0),  -- per one unit of the item (e.g. per meal)
  unit        TEXT    NOT NULL DEFAULT 'kg',
  UNIQUE (item_id, ingredient)
);

-- Which partners were told about a listing, and in which round
CREATE TABLE IF NOT EXISTS listing_notifications (
  listing_id      INTEGER NOT NULL REFERENCES surplus_listings(id) ON DELETE CASCADE,
  partner_org_id  INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  round_no        INTEGER NOT NULL,
  notified_at     TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (listing_id, partner_org_id)
);

-- Admin overrides of interface text, per language
CREATE TABLE IF NOT EXISTS translations (
  lang        TEXT    NOT NULL CHECK (lang <> 'en'),
  phrase      TEXT    NOT NULL,
  value       TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (lang, phrase)
);

CREATE INDEX IF NOT EXISTS idx_logs_org_date     ON daily_logs(org_id, log_date);
CREATE INDEX IF NOT EXISTS idx_listings_status   ON surplus_listings(status, best_before);
CREATE INDEX IF NOT EXISTS idx_requests_partner  ON pickup_requests(partner_org_id, status);
CREATE INDEX IF NOT EXISTS idx_notif_user        ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_audit_created     ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_inventory_org     ON inventory_batches(org_id, status, expiry_at);
CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(status);
CREATE INDEX IF NOT EXISTS idx_events_org        ON org_events(org_id, event_date);
CREATE INDEX IF NOT EXISTS idx_sessions_user     ON sessions(user_id);

-- ===================== WAI v.1.02 =====================
-- Geography: the platform runs in many countries and cities
CREATE TABLE IF NOT EXISTS countries (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  code          TEXT    NOT NULL UNIQUE,          -- ISO 3166-1 alpha-2 (IN, AE, GB …)
  name          TEXT    NOT NULL,
  currency      TEXT    NOT NULL DEFAULT 'INR',
  timezone      TEXT    NOT NULL DEFAULT 'Asia/Kolkata',
  phone_code    TEXT    NOT NULL DEFAULT '+91',
  units         TEXT    NOT NULL DEFAULT 'metric' CHECK (units IN ('metric','imperial')),
  privacy_law   TEXT,                              -- DPDP 2023, GDPR, UAE PDPL …
  languages     TEXT    NOT NULL DEFAULT 'en',     -- comma separated
  meal_value    REAL    NOT NULL DEFAULT 50,       -- value of one meal in local currency (receipts, impact)
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS cities (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  country_id    INTEGER NOT NULL REFERENCES countries(id) ON DELETE CASCADE,
  name          TEXT    NOT NULL,
  state         TEXT,
  lat           REAL,
  lng           REAL,
  status        TEXT    NOT NULL DEFAULT 'live' CHECK (status IN ('live','coming_soon','paused')),
  settings      TEXT,                              -- JSON overrides: radius_km, notify_top, cascade_minutes …
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (country_id, name)
);
CREATE TABLE IF NOT EXISTS city_waitlist (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  city_id       INTEGER REFERENCES cities(id) ON DELETE CASCADE,
  city_name     TEXT,
  name          TEXT    NOT NULL,
  email         TEXT    NOT NULL,
  kind          TEXT    NOT NULL DEFAULT 'provider',
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS country_holidays (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  country_code  TEXT    NOT NULL,
  holiday_date  TEXT    NOT NULL,
  name          TEXT    NOT NULL,
  source        TEXT    NOT NULL DEFAULT 'admin',  -- admin | api
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (country_code, holiday_date)
);

-- Messaging: web push subscriptions and every outgoing / incoming message (email, SMS, WhatsApp, Telegram)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint    TEXT    NOT NULL UNIQUE,
  p256dh      TEXT    NOT NULL,
  auth        TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS messages_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  direction   TEXT    NOT NULL DEFAULT 'out' CHECK (direction IN ('out','in')),
  channel     TEXT    NOT NULL,                    -- email | sms | whatsapp | telegram | push | ivr
  address     TEXT,
  subject     TEXT,
  body        TEXT,
  status      TEXT    NOT NULL DEFAULT 'queued',   -- queued | sent | failed | skipped | received
  error       TEXT,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- AI assistant and AI Studio
CREATE TABLE IF NOT EXISTS chat_messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER REFERENCES users(id) ON DELETE CASCADE,
  visitor     TEXT,                                -- anonymous website visitor id
  role        TEXT    NOT NULL CHECK (role IN ('user','assistant')),
  content     TEXT    NOT NULL,
  meta        TEXT,                                -- JSON: tools used, engine, pending action
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS studio_assets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  org_id      INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL CHECK (kind IN ('image','video','animation','docx','pptx','pdf','audio')),
  title       TEXT    NOT NULL,
  path        TEXT    NOT NULL,
  mime        TEXT,
  size        INTEGER,
  parent_id   INTEGER REFERENCES studio_assets(id) ON DELETE SET NULL,
  prompt      TEXT,
  engine      TEXT,                                -- local | openai | gemini | stability …
  meta        TEXT,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Social media
CREATE TABLE IF NOT EXISTS social_accounts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  platform    TEXT    NOT NULL,                    -- facebook | instagram | linkedin | youtube | x | telegram | threads | pinterest
  name        TEXT    NOT NULL,
  external_id TEXT,                                -- page id / ig user id / channel id / chat id …
  token_enc   TEXT,
  extra       TEXT,                                -- JSON (encrypted parts excluded)
  city_id     INTEGER REFERENCES cities(id) ON DELETE SET NULL,
  status      TEXT    NOT NULL DEFAULT 'connected',
  connected_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS social_posts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title       TEXT,
  caption     TEXT    NOT NULL,
  asset_id    INTEGER REFERENCES studio_assets(id) ON DELETE SET NULL,
  account_ids TEXT    NOT NULL,                    -- JSON array
  link_code   TEXT,
  scheduled_at TEXT,
  status      TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_approval','scheduled','publishing','published','partly_published','failed')),
  approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  results     TEXT,                                -- JSON per account
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS ad_campaigns (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  platform    TEXT    NOT NULL,                    -- meta | google | linkedin
  name        TEXT    NOT NULL,
  objective   TEXT    NOT NULL DEFAULT 'traffic',
  daily_budget REAL   NOT NULL,
  currency    TEXT    NOT NULL DEFAULT 'INR',
  start_date  TEXT,
  end_date    TEXT,
  targeting   TEXT,                                -- JSON
  post_id     INTEGER REFERENCES social_posts(id) ON DELETE SET NULL,
  link_code   TEXT,
  status      TEXT    NOT NULL DEFAULT 'draft',    -- draft | submitted | active | paused | failed | ended
  external_ids TEXT,
  metrics     TEXT,
  error       TEXT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tracked_links (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT    NOT NULL UNIQUE,
  target      TEXT    NOT NULL,
  source      TEXT,                                -- utm_source (instagram, referral …)
  medium      TEXT,
  campaign    TEXT,
  org_id      INTEGER REFERENCES organizations(id) ON DELETE CASCADE,   -- referral links
  clicks      INTEGER NOT NULL DEFAULT 0,
  registrations INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Impact, trust and safety
CREATE TABLE IF NOT EXISTS ledger (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT    NOT NULL,                    -- delivery | donor_offer | receipt | certificate
  entity_id   INTEGER,
  payload     TEXT    NOT NULL,
  prev_hash   TEXT    NOT NULL,
  hash        TEXT    NOT NULL UNIQUE,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS hotspots (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,
  lat         REAL    NOT NULL,
  lng         REAL    NOT NULL,
  need_level  INTEGER NOT NULL DEFAULT 3 CHECK (need_level BETWEEN 1 AND 5),
  people_est  INTEGER,
  city_id     INTEGER REFERENCES cities(id) ON DELETE SET NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS fridges (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  address     TEXT,
  lat         REAL    NOT NULL,
  lng         REAL    NOT NULL,
  city_id     INTEGER REFERENCES cities(id) ON DELETE SET NULL,
  host_org_id INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  fill_level  INTEGER NOT NULL DEFAULT 0 CHECK (fill_level BETWEEN 0 AND 100),
  status      TEXT    NOT NULL DEFAULT 'working' CHECK (status IN ('working','full','empty','out_of_order')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS emergencies (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT    NOT NULL,
  description TEXT,
  city_id     INTEGER REFERENCES cities(id) ON DELETE SET NULL,
  lat         REAL,
  lng         REAL,
  meals_needed INTEGER,
  status      TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  closed_at   TEXT
);
CREATE TABLE IF NOT EXISTS donor_offers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  phone       TEXT    NOT NULL,
  email       TEXT,
  event_type  TEXT    NOT NULL DEFAULT 'home',     -- home | wedding | party | religious | corporate | other
  description TEXT    NOT NULL,
  meals_estimate INTEGER NOT NULL,
  is_veg      INTEGER NOT NULL DEFAULT 1,
  address     TEXT    NOT NULL,
  lat         REAL,
  lng         REAL,
  city_id     INTEGER REFERENCES cities(id) ON DELETE SET NULL,
  best_before TEXT    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open','claimed','collected','expired','cancelled')),
  claimed_by  INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  otp_hash    TEXT,
  meals_delivered INTEGER,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS mess_rsvps (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  rsvp_date   TEXT    NOT NULL,
  meal_slot   TEXT    NOT NULL,
  member_hash TEXT    NOT NULL,                    -- hashed roll number — no names stored
  eating      INTEGER NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (org_id, rsvp_date, meal_slot, member_hash)
);
CREATE TABLE IF NOT EXISTS receipts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  number      TEXT    NOT NULL UNIQUE,
  request_id  INTEGER REFERENCES pickup_requests(id) ON DELETE SET NULL,
  ngo_org_id  INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider_org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  value_amount REAL   NOT NULL,
  currency    TEXT    NOT NULL DEFAULT 'INR',
  reg_no      TEXT,                                -- NGO 80G / 12A registration number
  path        TEXT,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sponsors (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  logo        TEXT,
  url         TEXT,
  note        TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS recalls (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  item_id     INTEGER REFERENCES food_items(id) ON DELETE SET NULL,
  listing_id  INTEGER REFERENCES surplus_listings(id) ON DELETE SET NULL,
  from_date   TEXT,
  to_date     TEXT,
  reason      TEXT    NOT NULL,
  affected    TEXT,                                -- JSON list of partner orgs reached
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS volunteer_hours (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  volunteer_id INTEGER NOT NULL REFERENCES volunteers(id) ON DELETE CASCADE,
  request_id   INTEGER REFERENCES pickup_requests(id) ON DELETE SET NULL,
  work_date    TEXT    NOT NULL,
  hours        REAL    NOT NULL CHECK (hours > 0 AND hours <= 24),
  note         TEXT,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS containers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  code        TEXT    NOT NULL,
  kind        TEXT    NOT NULL DEFAULT 'box',
  holder_org_id INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  status      TEXT    NOT NULL DEFAULT 'home' CHECK (status IN ('home','out','lost','retired','cleaning','damaged')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (org_id, code)
);

-- Integrations
CREATE TABLE IF NOT EXISTS api_keys (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,
  prefix      TEXT    NOT NULL,
  key_hash    TEXT    NOT NULL UNIQUE,
  scopes      TEXT    NOT NULL DEFAULT 'read',     -- read | pos | iot | write
  last_used   TEXT,
  revoked     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS webhooks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  url         TEXT    NOT NULL,
  events      TEXT    NOT NULL,                    -- comma separated: listing.created, request.delivered …
  secret      TEXT    NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  last_status TEXT,
  last_at     TEXT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS iot_devices (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL CHECK (kind IN ('scale','bin','temperature')),
  name        TEXT    NOT NULL,
  key_hash    TEXT    NOT NULL UNIQUE,
  item_id     INTEGER REFERENCES food_items(id) ON DELETE SET NULL,
  min_c       REAL,
  max_c       REAL,
  last_value  REAL,
  last_seen   TEXT,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS iot_readings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id   INTEGER NOT NULL REFERENCES iot_devices(id) ON DELETE CASCADE,
  value       REAL    NOT NULL,
  unit        TEXT    NOT NULL,
  item_id     INTEGER REFERENCES food_items(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_iot_readings ON iot_readings (device_id, created_at);
CREATE TABLE IF NOT EXISTS subscriptions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  plan        TEXT    NOT NULL,
  amount      REAL    NOT NULL,
  currency    TEXT    NOT NULL DEFAULT 'INR',
  status      TEXT    NOT NULL DEFAULT 'created' CHECK (status IN ('created','active','failed','cancelled','expired')),
  gateway_order_id TEXT,
  gateway_payment_id TEXT,
  period_end  TEXT,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- v1.04: Trash. A deleted record (and every record that would be removed with it) is kept here as JSON
-- for 30 days so it can be restored with the same id. "Delete forever" or the 30-day clean-up removes it.
CREATE TABLE IF NOT EXISTS trash (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT    NOT NULL,                 -- story | message | user | organization | food_item | …
  table_name  TEXT    NOT NULL,
  row_id      TEXT    NOT NULL,
  label       TEXT    NOT NULL,
  org_id      INTEGER,                          -- owner organisation (kitchen / NGO trash); NULL = admin trash
  snapshot    TEXT    NOT NULL,                 -- JSON: row + linked rows
  linked      TEXT,                             -- JSON: { table: count } shown to the user
  files       TEXT,                             -- JSON: files removed from disk on "delete forever"
  deleted_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  deleted_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  purge_after TEXT    NOT NULL DEFAULT (datetime('now', '+30 days'))
);
CREATE INDEX IF NOT EXISTS idx_trash_org ON trash(org_id, deleted_at);

-- v1.07: website drafts (saved but not live yet) and the history of every published version.
-- key is the site_content key, e.g. "hero" or "hero:hi". A revision with value NULL means "the built-in default".
CREATE TABLE IF NOT EXISTS site_drafts (
  key         TEXT    PRIMARY KEY,
  value       TEXT    NOT NULL,
  updated_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS site_revisions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  key          TEXT    NOT NULL,
  value        TEXT,
  published_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  published_at TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_site_revisions ON site_revisions(key, id);

-- ===================== added in WAI v.1.11 =====================

-- users.pw_changed_at INTEGER (unix ms) is added by server/bootstrap.js (COLUMNS): tokens older than it are refused.

-- Security questions for "Forgot password". Answers are stored only as scrypt hashes (normalised: lower case, single spaces).
CREATE TABLE IF NOT EXISTS security_answers (
  user_id      INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  q1           TEXT    NOT NULL,
  a1_hash      TEXT    NOT NULL,
  q2           TEXT    NOT NULL,
  a2_hash      TEXT    NOT NULL,
  fail_count   INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  updated_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- One-time codes sent by email or SMS for "Forgot password". Only a hash of the code is kept.
CREATE TABLE IF NOT EXISTS reset_codes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel     TEXT    NOT NULL CHECK (channel IN ('email','sms')),
  code_hash   TEXT    NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  used        INTEGER NOT NULL DEFAULT 0,
  expires_at  TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reset_codes_user ON reset_codes(user_id, used);

-- Support tickets from the kitchen / NGO panels and the website contact form
CREATE TABLE IF NOT EXISTS support_tickets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  org_id      INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  source      TEXT    NOT NULL DEFAULT 'panel',     -- panel | website
  panel       TEXT,                                 -- provider | ngo | website
  name        TEXT,
  email       TEXT    NOT NULL,
  category    TEXT    NOT NULL,
  subject     TEXT    NOT NULL,
  body        TEXT    NOT NULL,
  priority    TEXT    NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','high')),
  status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','solved','closed')),
  faq_id      INTEGER REFERENCES faqs(id) ON DELETE SET NULL, -- help article sent automatically, if any
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  solved_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_support_status ON support_tickets(status, priority);
CREATE INDEX IF NOT EXISTS idx_support_org ON support_tickets(org_id);

CREATE TABLE IF NOT EXISTS support_messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id   INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  author_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  from_admin  INTEGER NOT NULL DEFAULT 0,
  automatic   INTEGER NOT NULL DEFAULT 0,
  body        TEXT    NOT NULL,
  emailed     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- ===================== added in WAI v.1.14 =====================
-- (columns added by server/bootstrap.js COLUMNS: surplus_listings.photo, organizations.weekly_report,
--  complaints.assigned_to, org_documents.expires_on, volunteers.email)
-- An NGO confirms it stopped serving recalled food
CREATE TABLE IF NOT EXISTS recall_acks (
  recall_id  INTEGER NOT NULL REFERENCES recalls(id) ON DELETE CASCADE,
  org_id     INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  note       TEXT,
  acked_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (recall_id, org_id)
);

-- ---------------- WAI v1.19: inventory, containers, receipts, recalls, stories, billing, support ----------------
CREATE TABLE IF NOT EXISTS suppliers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,
  contact     TEXT,
  phone       TEXT,
  email       TEXT,
  categories  TEXT,
  lead_days   INTEGER NOT NULL DEFAULT 1,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (org_id, name)
);
CREATE TABLE IF NOT EXISTS purchase_orders (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  status      TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','ordered','partly_received','received','cancelled')),
  expected_on TEXT,
  note        TEXT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS po_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  po_id       INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,
  kind        TEXT    NOT NULL DEFAULT 'raw',
  quantity    REAL    NOT NULL CHECK (quantity > 0),
  unit        TEXT    NOT NULL DEFAULT 'kg',
  unit_price  REAL,
  received_qty REAL   NOT NULL DEFAULT 0
);
-- every stock change is a new row; nothing is overwritten silently
CREATE TABLE IF NOT EXISTS stock_moves (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  batch_id    INTEGER REFERENCES inventory_batches(id) ON DELETE SET NULL,
  item_name   TEXT    NOT NULL,
  kind        TEXT    NOT NULL,                    -- received | used | donated | discarded | adjusted | restored
  qty         REAL    NOT NULL,
  unit        TEXT    NOT NULL,
  balance     REAL,
  reason      TEXT,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_stock_moves_org ON stock_moves(org_id, created_at);
CREATE TABLE IF NOT EXISTS container_moves (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  container_id INTEGER NOT NULL REFERENCES containers(id) ON DELETE CASCADE,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  action      TEXT    NOT NULL,                    -- added | issued | returned | cleaned | lost | damaged | found | retired
  partner_org_id INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  condition   TEXT,
  note        TEXT,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS recall_files (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  recall_id   INTEGER NOT NULL REFERENCES recalls(id) ON DELETE CASCADE,
  media_id    INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  label       TEXT,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS promo_codes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT    NOT NULL UNIQUE,
  kind        TEXT    NOT NULL DEFAULT 'percent' CHECK (kind IN ('percent','fixed')),
  value       REAL    NOT NULL CHECK (value > 0),
  expires_on  TEXT,
  max_uses    INTEGER,
  used        INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS support_notes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id   INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  author_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body        TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS consents (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  key         TEXT    NOT NULL,
  value       INTEGER NOT NULL,
  version     TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- ---------------- WAI v1.21: kitchen day, inspections, emergency teams and requests ----------------
CREATE TABLE IF NOT EXISTS kitchen_tasks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  task_date   TEXT    NOT NULL,
  title       TEXT    NOT NULL,
  kind        TEXT    NOT NULL DEFAULT 'task' CHECK (kind IN ('task','quality')),
  assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
  due_time    TEXT,
  priority    TEXT    NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high')),
  status      TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done')),
  done_at     TEXT,
  done_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_kitchen_tasks_day ON kitchen_tasks(org_id, task_date);
CREATE TABLE IF NOT EXISTS prep_status (
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  plan_date   TEXT    NOT NULL,
  item_id     INTEGER NOT NULL REFERENCES food_items(id) ON DELETE CASCADE,
  planned_qty REAL,
  status      TEXT    NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','preparing','prepared','served')),
  updated_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (org_id, plan_date, item_id)
);
CREATE TABLE IF NOT EXISTS kitchen_notes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  note_date   TEXT    NOT NULL,
  body        TEXT    NOT NULL,
  author_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS inspections (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  scheduled_at TEXT   NOT NULL,
  inspector_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status      TEXT    NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','passed','conditional','failed','cancelled')),
  score       INTEGER CHECK (score IS NULL OR (score BETWEEN 0 AND 100)),
  notes       TEXT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  done_at     TEXT
);
CREATE TABLE IF NOT EXISTS emergency_teams (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  emergency_id INTEGER NOT NULL REFERENCES emergencies(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,
  lead_name   TEXT,
  phone       TEXT,
  members     INTEGER NOT NULL DEFAULT 1,
  status      TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active','standby','released')),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS emergency_requests (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  emergency_id INTEGER NOT NULL REFERENCES emergencies(id) ON DELETE CASCADE,
  item        TEXT    NOT NULL,
  quantity    REAL    NOT NULL CHECK (quantity > 0),
  unit        TEXT    NOT NULL DEFAULT 'meals',
  status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open','fulfilled','cancelled')),
  fulfilled_by INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  fulfilled_at TEXT
);

-- ---------------- WAI v1.22: notification engine, login activity, profile, AI conversations ----------------
CREATE TABLE IF NOT EXISTS notification_state (
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  is_read       INTEGER NOT NULL DEFAULT 0,
  is_important  INTEGER NOT NULL DEFAULT 0,
  hidden        INTEGER NOT NULL DEFAULT 0,
  read_at       TEXT,
  PRIMARY KEY (user_id, notification_id)
);
CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  in_app        INTEGER NOT NULL DEFAULT 1,
  sound         INTEGER NOT NULL DEFAULT 1,
  sound_critical INTEGER NOT NULL DEFAULT 1,
  desktop       INTEGER NOT NULL DEFAULT 0,
  categories    TEXT    NOT NULL DEFAULT '[]',
  updated_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS notification_delivery_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id       INTEGER REFERENCES users(id) ON DELETE CASCADE,
  channel       TEXT    NOT NULL,
  delivery_status TEXT  NOT NULL,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ndl_notif ON notification_delivery_logs(notification_id);
CREATE TABLE IF NOT EXISTS login_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER REFERENCES users(id) ON DELETE CASCADE,
  email         TEXT,
  success       INTEGER NOT NULL,
  reason        TEXT,
  method        TEXT    NOT NULL DEFAULT 'password',
  ip            TEXT,
  user_agent    TEXT,
  location      TEXT,                      -- v1.24: city, region, country when known
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_login_events_user ON login_events(user_id, id);
CREATE TABLE IF NOT EXISTS verify_codes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel       TEXT    NOT NULL CHECK (channel IN ('email','phone')),
  target        TEXT    NOT NULL,
  code_hash     TEXT    NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  used          INTEGER NOT NULL DEFAULT 0,
  expires_at    TEXT    NOT NULL,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS ai_conversations (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER REFERENCES users(id) ON DELETE CASCADE,
  visitor       TEXT,
  org_id        INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  title         TEXT    NOT NULL DEFAULT 'New conversation',
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ai_conv_user ON ai_conversations(user_id, updated_at);
CREATE TABLE IF NOT EXISTS ai_usage (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  org_id        INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  engine        TEXT    NOT NULL,
  provider      TEXT,
  model         TEXT,
  tools         TEXT,
  chars_in      INTEGER NOT NULL DEFAULT 0,
  chars_out     INTEGER NOT NULL DEFAULT 0,
  ms            INTEGER,
  ok            INTEGER NOT NULL DEFAULT 1,
  error         TEXT,
  page          TEXT,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS ai_feedback (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id    INTEGER NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id       INTEGER REFERENCES users(id) ON DELETE CASCADE,
  visitor       TEXT,
  rating        INTEGER NOT NULL CHECK (rating IN (-1, 1)),
  note          TEXT,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, id);
CREATE INDEX IF NOT EXISTS idx_notif_org ON notifications(org_id, id);
