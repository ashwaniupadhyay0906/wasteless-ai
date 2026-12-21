# Design: workflow, database and ML

## End-to-end workflow

```
Provider registers ──► Admin approves & verifies ──► Provider adds menu items
        │
        ▼
Daily food log (prepared / sold / wasted per item)  ──►  training data
        │
        ▼
Admin trains model (Federated: FedAvg across providers)
        │
        ▼
7-day forecast + recommended preparation + waste-risk alerts  ──► kitchen prepares less
        │
        ▼ (still some surplus)
Provider lists surplus ──► top-5 matched partners notified
        │
        ▼
NGO requests pickup ──► Provider accepts (others auto-declined, listing reserved)
        │
        ▼
NGO food safety check ──► picked up (or refused → complaint) ──► delivered (meals, place, people) ──► rating
        │
        ▼
Impact (website + dashboards)
```

Background jobs: open listings past their best-before time become `expired` (every minute); forecasts are refreshed every 6 hours and after every training run.

## Database (35 tables)

| Table | Purpose | Key columns |
|---|---|---|
| `organizations` | Providers and partners | `kind` (provider/partner), `org_type`, `lat`, `lng`, `capacity_meals`, `verified` |
| `users` | Logins | `role` (admin/provider/ngo), `status` (pending/active/suspended), `org_id` |
| `food_items` | Provider menu | `name`, `unit`, `shelf_life_hours`, `is_veg`, `active` |
| `daily_logs` | Training data | `item_id`, `log_date`, `prepared`, `sold`, `wasted`, `special_event` — unique per item/day |
| `forecasts` | Stored predictions | `target_date`, `predicted_demand`, `recommended_prep`, `waste_risk`, `risk_level`, `model_id` |
| `surplus_listings` | Food offered | `quantity`, `meals_estimate`, `best_before`, pickup window, `status` |
| `pickup_requests` | Partner ↔ listing | `status` flow, `match_score`, `distance_km`, `meals_delivered`, timestamps |
| `notifications` | In-app alerts | `user_id` or `org_id`, `kind`, `message`, `is_read` |
| `stories` | Public stories | `status` (pending/published/rejected) |
| `contact_messages` | Contact form | `status` (new/read/resolved) |
| `ml_models` | Trained models | `mode`, `weights` (JSON), `sigma`, `metrics` (JSON), `is_active` |
| `fl_rounds` | Federated history | `round_no`, `clients`, `train_loss`, `val_mae` |
| `audit_logs` | Every important action | `user_id`, `action`, `entity`, `details`, `ip` |

| `volunteers` | NGO volunteers | `name`, `phone`, `vehicle`, `active` |
| `org_events` | Special days | `event_date`, `name` — feed the forecast |
| `inventory_batches` | Stock with expiry | `kind`, `quantity`, `expiry_at`, `status` |
| `distributions` | Where delivered food went | `place`, `group_type`, `people_served` |
| `safety_checks` | Check at pickup | `condition_ok`, `packaging_ok`, `temperature_ok`, `notes` |
| `ratings` | Partner rates provider | `rating` 1–5, `comment` |
| `complaints` | Incidents | `kind`, `status`, `resolution` |
| `media` | Uploaded files | `path`, `mime`, `purpose` (site = public, document = private) |
| `org_documents` | Verification documents | `doc_type`, `status`, `review_note` |
| `site_content` | Website text (CMS) | `key`, `value` (JSON) |
| `slides`, `faqs` | Slideshow and FAQ | `sort_order`, `active` |
| `settings` | Platform settings | `key`, `value` (JSON) |
| `announcements` | Broadcasts | `audience`, `recipients` |
| `releases` | Software updates | `version`, `items` (JSON), `status`, `source` |
| `password_resets` | Reset requests | `token_hash`, `status`, `expires_at` |

New columns: `users.org_role` (manager/staff), `users.admin_role`, `organizations.veg_only`, `organizations.fl_opt_in`, `daily_logs.waste_reason`, `pickup_requests.volunteer_id`. `server/bootstrap.js` adds them to older databases automatically.

Relationships: an organisation has many users, items, logs, listings; a listing has many pickup requests (one per partner); a model has many FL rounds and forecasts.
`db/schema.sql` is what the app runs (SQLite through Node's built-in driver). `db/schema.postgres.sql` is the same design for PostgreSQL (tested on PostgreSQL 16).

## Security

- Passwords hashed with scrypt (random salt); tokens are HMAC-SHA256 JWTs that expire (12 h default).
- Role checks on every route; providers/NGOs can only see and change their own organisation's data.
- New accounts need admin approval; suspended users cannot log in.
- Input validation on every write, parameterised SQL everywhere, rate limits on login, register and contact.
- Audit log of logins, approvals, listings, requests, training runs.

## Machine learning

**Target:** demand for an item on a day (= quantity sold/served).

**Features (scale-free):** with `s` = average demand of the previous 7 days,
`[1, lag1/s, lag7/s, mean14/s, weekday one-hot (Mon–Sat), special_event]` and target `demand/s`.
Dividing by `s` lets one shared model serve a 40-meal canteen and a 900-meal hotel.

**Model:** linear regression trained by mini-batch gradient descent with L2 regularisation. Forecasts for 7 days are made recursively (each predicted day feeds the next).

**Evaluation:** the last 14 days of every kitchen are held out. Reported: MAE (units), MAPE, and two baselines — 7-day moving average and "same day last week".

**Recommended preparation:** `expected demand + 0.25 × σ` (small safety buffer). σ is the model's residual spread scaled to the item.

**Waste risk:** probability that more than 10 % of the planned quantity is left over, `P(demand < 0.9 × planned)`, using a normal approximation. Low < 35 % ≤ Medium < 60 % ≤ High. Shown for the recommended quantity and for the kitchen's usual quantity (average of the last 7 days) — the latter drives the alerts.

**Federated learning (FedAvg):** each provider is a client. Every round, each client starts from the global weights, trains a few local epochs on *its own rows only*, and returns `(weights, number of rows)`. The server averages the weights, weighted by row count. Validation error per round is recorded in `fl_rounds`. The ML panel compares this against centralized training on pooled data.

> In this implementation the clients run inside the server process (a simulation, as is standard for a project of this scope). The training function for each client only receives that client's rows. In a production deployment the same `trainLocal` step would run on each kitchen's own device, and only weights would be uploaded.

**Limitations to mention in the report:** demand is measured as "sold", so on days a kitchen ran out the true demand was higher (censored data); the model needs about two weeks of history per item, and training needs roughly three weeks of logs across kitchens.

## Website content and versions

The landing page has no fixed text: on load it calls `/api/public/site` and draws the hero, slides, panels, FAQ, policies, footer, announcement bar and maintenance notice from the `site_content`, `slides` and `faqs` tables. The admin edits them in **Website content**; defaults are created on first start. Layout and animation stay in code so the design cannot be broken from the CMS.

Versions use the format **WAI v.X.YY**. Built-in notes live in `server/releases.js` and are written to `releases` on start-up; admins can add releases from **Software updates**. The highest published version is shown in the website footer and in every panel; each user sees "What's new" once after a new version.

## Differential privacy (optional)

Before a kitchen's update leaves it, the change in weights is clipped to `clip_norm` and Gaussian noise (`dp_noise × clip_norm`, divided by the number of kitchens) is added. This is a practical privacy safeguard; it does not by itself give a formal ε guarantee, which would need privacy accounting across rounds.

## What changed in WAI v.1.01

**New tables:**
- `sessions`: cookie sessions with CSRF token, IP and device.
- `holidays`: the national calendar used by every forecast.
- `weather_daily`: Open-Meteo cache per 0.1° area.
- `recipe_items`: ingredients per portion.
- `listing_notifications`: the notification cascade.
- `translations`: admin edits to the phrasebooks.

**New columns:**
- `users`: lang, theme, totp_secret, totp_enabled, recovery_codes, failed_logins, locked_until.
- `food_items`: meal_slot.
- `daily_logs`: ran_out, unmet.
- `pickup_requests`: vol_lat, vol_lng, vol_loc_at.
- `faqs` and `slides`: i18n.

**Forecast features (13):**
- bias, yesterday, same day last week, 14-day mean, weekday dummies (Mon–Sat), special day or holiday, max temperature, rain.
- The target is **demand = sold + unmet**, so stock-out days are no longer under-counted.
- The Python service returns a mean and a standard deviation. The 80% range is the mean ± 1.2816·sd. The recommendation is the mean + `buffer_sd`·sd.
- If the Python service is not reachable, the same model runs in JavaScript, so the system keeps working.

**Notification cascade:**
- A new listing notifies the best `notify_top` partners straight away.
- Every `cascade_minutes`, if the listing is still open, the next group is notified, up to `cascade_rounds`.
- Every notification is pushed live over WebSocket.

**Security:**
- Session cookies are HttpOnly and SameSite=Lax, plus Secure in production.
- Non-GET requests are checked against a CSRF token.
- Two-step verification uses TOTP (RFC 6238), with 8 one-time recovery codes.
- After 5 wrong passwords, the account is locked for 15 minutes.
- Passwords must have letters and numbers, must not be common, and must not contain the email name.
- Security headers: CSP, X-Frame-Options DENY, nosniff, Referrer-Policy, and HSTS in production.
- Changing a password or suspending a user signs out their other sessions.

**Languages:**
- Every piece of text on screen is an English phrase that is looked up in `i18n/hi.json` or `i18n/hinglish.json`.
- Server messages with values use `{placeholders}`, which are translated on both the server and the browser.
- Website content (CMS) is stored per language (`key:hi`, `key:hinglish`). Untranslated sections fall back to English.

**Branding:**
- The uploaded logo goes to the Python service. It removes the border-coloured background (connected region plus soft edge) and trims the image.
- It then makes 16/32/48/180/192/512 icons and a multi-size favicon.
- The logo's brightness decides whether a light plate is shown behind it on dark surfaces.
