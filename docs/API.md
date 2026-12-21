# REST API

Base URL: `/api`. JSON in, JSON out.

**Authentication (v1.01):**
- The website and dashboards use an **HttpOnly session cookie** (`wl_sid`). Every non-GET request must send the `X-CSRF-Token` header, using the `csrf` value returned by `/auth/login` or `/auth/me`.
- API clients such as scripts and tests can send `"api": true` in the login body, then use `Authorization: Bearer <token>`.
- Send `X-Lang: hi` or `hinglish` to get error and success messages in that language.
Errors: `{ "error": "message", "details": { "field": "problem" } }` with status 400/401/403/404/409/429/500.

## Auth & common
| Method | Path | Role | Purpose |
|---|---|---|---|
| POST | `/auth/register` | public | Create provider/NGO account + organisation (pending until approved) |
| POST | `/auth/login` | public | Returns `{ token, user }` |
| GET | `/auth/me` | any | Current user + organisation |
| POST | `/auth/password` | any | Change password `{ current, next }` |
| GET | `/notifications` | any | Latest 50 notifications |
| POST | `/notifications/read` | any | Mark all read |
| PATCH | `/profile` | provider, ngo | Update `lat, lng, phone, address, capacity_meals` |

## Public (landing page)
| GET | `/public/impact` | Meals delivered, rescues, verified providers/partners, cities |
|---|---|---|
| GET | `/public/forecast-preview` | Network-wide next-day forecast or `null` |
| GET | `/public/stories` | Published stories |
| POST | `/public/contact` | `{ name, email, subject?, message }` |
| GET | `/health` | Health check |

## Food provider
| Method | Path | Purpose |
|---|---|---|
| GET | `/provider/summary` | 30-day totals, waste rate, trend, listings, donations |
| GET/POST | `/provider/items` | List / add menu items |
| PATCH | `/provider/items/:id` | Edit or (de)activate an item |
| GET | `/provider/logs?from=YYYY-MM-DD` | Daily log entries |
| POST | `/provider/logs` | Upsert `{ entries: [{ item_id, log_date, prepared, sold, wasted, special_event }] }` |
| GET | `/provider/forecast?days=7` | Per-item forecast with range, recommended prep and waste risk |
| GET | `/provider/alerts` | Over-preparation and expiry alerts |
| GET/POST | `/provider/listings` | List / publish surplus (notifies top-5 matched partners) |
| PATCH | `/provider/listings/:id` | Edit open listing or `{ status: "cancelled" }` |
| GET | `/provider/requests` | Pickup requests on my listings, ranked by match score |
| PATCH | `/provider/requests/:id` | `{ action: "accept" \| "reject" }` (accept reserves listing, auto-declines others) |
| POST | `/provider/stories` | Submit a story for review |

## NGO / partner
| Method | Path | Purpose |
|---|---|---|
| GET | `/ngo/summary` | Meals received, active pickups, 30-day trend |
| GET | `/ngo/listings?radius=25` | Open listings with `score`, `distance_km`, `hours_left` |
| POST | `/ngo/listings/:id/request` | Request a pickup `{ note? }` |
| GET | `/ngo/requests` | My pickups |
| PATCH | `/ngo/requests/:id` | `{ action: "picked_up" }`, `{ action: "delivered", meals_delivered }`, `{ action: "cancel" }` |
| POST | `/ngo/stories` | Submit a story for review |

## Admin
| Method | Path | Purpose |
|---|---|---|
| GET | `/admin/overview` | Platform KPIs and charts |
| GET | `/admin/users?status=&role=&q=` | Users |
| PATCH | `/admin/users/:id` | `{ status, verify_org }` |
| POST | `/admin/users` | Create another admin |
| GET / PATCH | `/admin/organizations[/:id]` | List / `{ verified }` |
| GET | `/admin/listings?status=` | All listings |
| GET / POST / PATCH / DELETE | `/admin/stories[/:id]` | Moderate / publish / delete |
| PATCH | `/admin/listings/:id` | `{ status: "cancelled", reason }` — admin cancels an open/reserved listing |
| PATCH | `/admin/donor-offers/:id` | `{ status: "cancelled", reason }` — admin cancels an open/claimed donor offer |
| DELETE | `/admin/messages/:id` | Delete a contact message |
| GET / PATCH | `/admin/messages[/:id]` | Contact messages |
| GET | `/admin/audit` | Audit log |

## ML (admin)
| Method | Path | Purpose |
|---|---|---|
| GET | `/ml/models` | Model history + active model |
| POST | `/ml/train` | `{ mode: "federated" \| "centralized", rounds }` → trains, activates, refreshes forecasts |
| POST | `/ml/activate/:id` | Switch active model |
| GET | `/ml/rounds/:id` | Federated rounds (loss, validation MAE) |
| GET | `/ml/compare?rounds=20` | Train both on the same split and compare (not saved) |
| GET | `/ml/data-stats` | Training rows per provider |

---

## Added in WAI v.1.00

### Public
| Method | Path | Purpose |
|---|---|---|
| GET | `/public/site` | All website content from the CMS: sections, slides, FAQs, current version |
| GET | `/public/version` | Current version, e.g. `{ "label": "WAI v.1.00" }` |
| GET | `/public/changelog` | Published release notes, newest first |
| POST | `/auth/forgot` | `{ email }` → creates a reset request for the admin |
| POST | `/auth/reset` | `{ token, password }` → sets a new password with an admin-issued link |

### Provider / NGO (shared)
| Method | Path | Purpose |
|---|---|---|
| PATCH | `/profile` | Also `veg_only` (NGO) and `fl_opt_in` (provider); manager only |
| GET/POST/PATCH | `/org/staff[/:id]` | Staff accounts (manager only) |
| POST | `/media` | Upload `{ filename, data: base64, purpose: "document" }` (PDF/PNG/JPG/WEBP ≤ 3 MB, stored privately) |
| GET/POST | `/documents` | Verification documents |
| GET/POST | `/complaints` | Report food safety issues, no-shows, delays |

### Provider
| Method | Path | Purpose |
|---|---|---|
| GET/POST/DELETE | `/provider/events[/:id]` | Special days used by the forecast |
| GET/POST/PATCH | `/provider/inventory[/:id]` | Stock with expiry; status in_stock/used/donated/discarded |
| GET | `/provider/reports?from&to` | By item, by waste reason, by week, donations |
| GET | `/provider/impact` | All-time impact, people reached, rating, waste first month vs last 30 days |
| POST | `/provider/logs` | entries may include `waste_reason` |

### NGO
| Method | Path | Purpose |
|---|---|---|
| PATCH | `/ngo/requests/:id` | `picked_up` now needs `condition_ok, packaging_ok, temperature_ok` (+ `notes`, `refuse`); `delivered` needs `place, group_type, people_served`; `assign` with `volunteer_id` |
| POST | `/ngo/requests/:id/rating` | `{ rating 1-5, comment }` after delivery |
| GET/POST/PATCH | `/ngo/volunteers[/:id]` | Volunteers |
| GET | `/ngo/schedule` | Upcoming accepted pickups |
| GET | `/ngo/reports?from&to` | Meals by month, by provider, people served by group, distribution log |

### Admin (each needs the matching admin role)
| Method | Path | Role | Purpose |
|---|---|---|---|
| PATCH | `/admin/admins/:id` | super | Change an admin's role |
| GET/PATCH | `/admin/complaints[/:id]` | moderator | Investigate / resolve / dismiss |
| GET/PATCH | `/admin/documents[/:id]` | verifier | Approve (verifies the organisation) or reject |
| GET | `/files/:mediaId` | verifier | View a private document |
| GET / POST | `/admin/password-resets`, `/:id/issue` | verifier | Issue a 24-hour reset link |
| GET/POST | `/admin/announcements` | moderator | Notify all / providers / NGOs |
| GET | `/admin/reports?from&to` | analyst | By city, month, top providers/partners, waste |
| GET | `/admin/map` | analyst | Organisations and active listings with coordinates |
| GET/PATCH | `/admin/settings[/:key]` | super | `matching`, `inventory` |
| GET | `/admin/system`, `/admin/system/backup` | super | Health, table sizes, errors, database backup download |
| GET/PATCH/POST | `/admin/cms`, `/admin/cms/:key`, `/admin/cms/:key/reset` | content | Website sections |
| POST/PATCH/DELETE | `/admin/slides…`, `/admin/faqs…`, `/admin/media/:id` | content | Slideshow, FAQ, media library |
| GET/POST/PATCH/DELETE | `/admin/releases[/:id]` | content | Software updates (draft → publish) |

### ML (analyst)
| Method | Path | Purpose |
|---|---|---|
| GET | `/ml/quality` | Missing days, outliers, heavy-waste days per provider |
| GET | `/ml/forecast-vs-actual?days=30` | Live error, drift vs training error |
| GET | `/ml/waste-impact` | Waste rate before vs after the first model |
| GET | `/ml/redistribution?days=90` | Fill rate, expiry rate, timings, safety pass rate, ratings |
| GET | `/ml/explain` | Model weights with plain-language meaning |
| POST | `/ml/experiment` | Train with custom settings, nothing saved |
| GET/PATCH | `/ml/settings` | Rounds, epochs, learning rate, DP noise, clipping, auto-retrain, drift alert; kitchen participation |

## Added in WAI v.1.01

### Auth, security and preferences
| Method | Path | Role | Purpose |
|---|---|---|---|
| POST | `/auth/register` | public | Now needs `consent: true` (DPDP); optional `lang` |
| POST | `/auth/login` | public | Sets the session cookie, returns `{ user, csrf }`. If two-step is on, it returns `{ twofa_required, challenge }` instead |
| POST | `/auth/2fa` | public | `{ challenge, code }` (6-digit code or a recovery code) → completes login |
| POST | `/auth/logout` | any | Ends the session |
| PATCH | `/auth/preferences` | any | `{ lang: en\|hi\|hinglish, theme: system\|light\|dark\|night\|contrast }` |
| POST | `/auth/2fa/setup` · `/auth/2fa/enable` · `/auth/2fa/disable` | any | TOTP setup (secret + otpauth URI), enable with a code (returns 8 recovery codes), disable with password |
| GET | `/auth/sessions` · POST `/auth/sessions/revoke-others` | any | Signed-in devices; sign out the others |
| GET | `/admin/security` | super | 2FA coverage, active sessions, locked accounts, security events |
| POST | `/admin/users/:id/unlock` · `/admin/users/:id/revoke-sessions` | verifier | Unlock after lockout; sign a user out everywhere |

### Languages, branding and holidays
| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/public/i18n/:lang` | public | Phrasebook for `hi` / `hinglish` (built-in plus admin edits) |
| GET | `/public/site?lang=` | public | Website content, slides and FAQ in that language |
| GET | `/public/branding` · `/public/manifest` · `/public/favicon` | public | Logo, colours, PWA manifest, favicon |
| GET/PATCH | `/admin/translations?lang=` | content | List phrases with missing ones, and save an override (an empty value removes it) |
| GET/PATCH | `/admin/cms?lang=` · `/admin/cms/:key` `{ value, lang }` | content | Website content per language |
| PATCH | `/admin/slides/:id` `{ caption_hi, caption_hinglish }` · `/admin/faqs/:id` `{ question, answer, lang }` | content | Translations of slides and FAQ |
| GET/PATCH | `/admin/branding` · POST `/admin/branding/logo` `{ data, variant, remove_bg, tolerance }` · POST `/admin/branding/reset` | content | Logo with background removal, which makes all icon sizes and the favicon |
| GET/POST/DELETE | `/admin/holidays` | content, analyst | Add one, import CSV text (`2026-11-08, Diwali` per line), or add the fixed national holidays `{ defaults: true, year }` |

### Kitchens and pickups
| Method | Path | Role | Purpose |
|---|---|---|---|
| POST | `/provider/logs` | provider | Entries may include `ran_out` and `unmet` (portions asked for after the item ran out) |
| GET | `/provider/forecast` | provider | Each day now has `low`, `high`, `sd`, `temp`, `rain`, `event`, and `engine` (python or javascript) |
| GET/POST/DELETE | `/provider/recipes` | provider manager | Ingredients per portion |
| GET | `/provider/ingredients?date=` | provider | Prep list by meal slot plus total ingredients |
| POST | `/provider/today-estimate` | provider | `{ entries: [{ item_id, prepared }] }` → expected leftover and chance of surplus |
| POST | `/ngo/requests/:id/location` | ngo | `{ lat, lng }` during an accepted or picked-up pickup; the provider sees it live |

### ML
| Method | Path | Role | Purpose |
|---|---|---|---|
| POST | `/ml/backtest` | analyst | Rolling-origin backtest of 6 models (needs the Python service) |
| GET | `/ml/adherence` | analyst | Waste on days when the recommendation was followed vs not |
| GET | `/ml/ai-status` · POST `/ml/weather/refresh` | analyst | Python service health, weather cache |

### Live updates (WebSocket)
Connect to `ws(s)://<host>/ws` with the session cookie. Events: `notification`, `listing`, `location` `{ request_id, lat, lng }`, `branding`, `version`.

### Python AI service (internal, port 8001)
`GET /health`, `POST /v1/train`, `POST /v1/forecast`, `POST /v1/backtest`, `POST /v1/image/logo`, `POST /v1/image/reencode`. It is only called by the Node server.

## Added in WAI v.1.02

The full, always-current list is generated from the router: **`GET /api/openapi.json`** (OpenAPI 3.0) and the
readable page **`/api-docs`**. Authentication for integrations: header `X-API-Key: wl_…` (create keys in
Integrations; scopes `read`, `pos`, `iot`, `write`). Devices use `X-Device-Key: dev_…`.

### Regions (countries, cities, languages)
| Method | Path | Notes |
|---|---|---|
| GET | `/api/public/geo` | Countries and cities (live / coming soon) |
| GET | `/api/public/languages` | Built-in and admin-added languages (with `dir`) |
| POST | `/api/public/waitlist` | `{name, email, city_id \| city_name, kind}` |
| GET/POST/PATCH | `/api/admin/geo`, `/api/admin/countries`, `/api/admin/cities/:id` | City status and per-city matching settings |
| GET/POST/DELETE | `/api/admin/country-holidays` | Import public holidays (Nager.Date / Calendarific) |
| POST/DELETE | `/api/admin/languages` | `{code, label, dir}` |
| GET | `/api/admin/geo/compare` | City comparison (30 days) |

### AI assistant and AI Studio
| Method | Path | Notes |
|---|---|---|
| GET | `/api/assistant/status`, `/api/assistant/history` | |
| POST | `/api/assistant/chat` | `{text, page}` → `{text, action?, navigate?}` (visitors allowed) |
| POST | `/api/assistant/actions/:id/confirm` | Runs an action the assistant proposed |
| POST | `/api/studio/generate` | `{kind: poster\|image\|animation\|video\|pdf\|docx\|pptx, prompt, template?, size?}` |
| POST | `/api/studio/assets/:id/edit` | `{prompt}` — every edit is a new version |
| POST | `/api/studio/upload`, `/api/studio/ocr` | Base64 upload (40 MB), text from a photo |

### Social media and ads (admin `social`)
`/api/social/accounts` (+ `/test`, OAuth `/api/social/oauth/:provider/start|callback`), `/api/social/posts`
(draft / approval / schedule / publish now, `PATCH {action: approve|reject|retry}`, `/metrics`),
`/api/social/caption`, `/api/social/links`, `/api/referral`, `/api/social/ads` (+ `/:id/launch|pause|metrics`).
Short links: `GET /r/:code` → 302 with UTM tags; registrations are counted.

### Pickups, trust and social impact
| Method | Path | Notes |
|---|---|---|
| PATCH | `/api/ngo/requests/:id` | `picked_up` takes `otp`; `delivered` takes `photo` (data URL), `lat`, `lng`, `beneficiary_rating`, `thanks_note` |
| GET | `/api/requests/:id/track` | Live position, distance and ETA |
| GET | `/api/requests/:id/proof` | Delivery photo (kitchen, NGO, admin) |
| POST | `/api/ngo/route-plan` | Nearest-neighbour + 2-opt route, Google Maps link |
| GET | `/api/public/transparency`, `/api/public/ticker`, `/api/public/leaderboard` | Live public numbers |
| GET | `/api/public/verify/:hash` | Tamper-proof ledger entry + chain check |
| POST/GET | `/api/public/donor-offers`, `/api/public/donor-offers/:token` | Homes, weddings, langars (no account) |
| GET/POST | `/api/ngo/donor-offers`, `/:id/claim`, `/:id/collect`, `/:id/release` | Handover code required |
| GET/POST | `/api/public/rsvp/:code`, `/api/provider/rsvp` | Hostel “kal khaunga” RSVP (roll numbers hashed) |
| CRUD | `/api/fridges`, `/api/ngo/hotspots`, `/api/admin/emergencies`, `/api/admin/sponsors`, `/api/containers` | |
| GET/POST | `/api/provider/recalls`, `/api/ngo/recalls` | Batch tracing and alerts |
| POST | `/api/ngo/requests/:id/receipt`, GET `/api/receipts/:id/pdf` | 80G receipts (ledger-backed) |
| POST/GET | `/api/ngo/volunteers/:id/account`, `/hours`, `/certificate` | Volunteer logins, hours, certificate PDF |
| GET | `/api/impact/me`, `/api/impact/zero-waste`, `/api/provider/safety-score` | Badges, nutrition, safety score |
| GET | `/api/inspect/orgs`, `/api/inspect/orgs/:id` | Food Safety Officer (read-only) |
| GET | `/api/admin/municipal`, `/api/admin/ledger`, `/api/admin/donor-offers` | |

### Integrations
| Method | Path | Notes |
|---|---|---|
| CRUD | `/api/api-keys`, `/api/webhooks` (+ `/test`) | Keys and webhook secrets are shown once |
| POST | `/api/integrations/pos/sales` | `{date, items:[{name\|item_id, sold, prepared?}]}` or Petpooja-style `{order:{…}}` |
| CRUD | `/api/iot/devices`; POST `/api/iot/readings` | `X-Device-Key`, `{value, unit?}` or `{readings:[…]}` |
| POST | `/api/provider/import` | CSV / XLSX (`commit: false` = preview) |
| POST | `/api/integrations/sms/inbound`, `/api/integrations/ivr/voice`, `/ivr/menu` | Twilio-signed; SMS commands `SURPLUS 20 dal chawal`, `STATUS`, `HELP` |
| POST | `/api/integrations/telegram/:secret`, `/api/me/telegram-link` | `/start CODE` links alerts |
| GET/POST | `/api/billing`, `/api/billing/order`, `/api/billing/verify`, `/api/integrations/razorpay/webhook` | Plans & payments |

Webhook events: `listing.created`, `request.accepted`, `request.picked_up`, `request.delivered`,
`donor_offer.created`, `recall.created`, `emergency.created`, `iot.alert`. Each POST carries
`X-WasteLess-Event` and `X-WasteLess-Signature: sha256=<HMAC-SHA256(secret, body)>`.

### Platform operations (super admin)
`/api/admin/config` + `/api/admin/config/:group` + `/api/admin/config/test/:channel`, `/api/admin/messages`,
`/api/admin/flags`, `/api/admin/backups` (+ download / delete), `/api/admin/monitoring`,
`/api/admin/view-as/:id` and `/api/auth/view-as/stop` (read-only, audited), `/api/push/key|subscribe|unsubscribe`,
`/api/me/export`, `/api/me/delete`, `/api/help`.

### Advanced ML
`/api/provider/insights` (anomalies, root causes, menu ideas, morning briefing), `/api/provider/why/:itemId`,
`/api/provider/what-if/:itemId?planned=`, `/api/provider/freshness`, `/api/ml/research`,
`/api/ml/privacy?rounds=&delta=`, `/api/ml/research/dataset.csv` (anonymised).


## Trash (v1.04)

Every delete moves the record — and everything the database would remove with it — to the trash for 30 days.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/trash` | Items you may see: admins by their role's sections, kitchen / NGO managers their own organisation |
| GET | `/api/trash/preview/:kind/:id` | `{ label, linked: { table: count }, blocked, days }` — shown before deleting |
| DELETE | `/api/trash/item/:kind/:id` | Move to trash → `{ trash_id, linked }` |
| POST | `/api/trash/bulk` | `{ items: [{ kind, id }] }` (max 200) |
| POST | `/api/trash/:id/restore` | Restore with the same ids; 409 if something it belongs to is gone or a duplicate now exists |
| POST | `/api/trash/restore-many` | `{ ids: [...] }` |
| DELETE | `/api/trash/:id` | Delete forever — super admin only |
| POST | `/api/trash/empty` | Empty the trash — super admin only |

Kinds: `story, message, announcement, slide, faq, media, sponsor, holiday, country_holiday, release, emergency, social_post, user, organization, food_item, recipe, org_event, iot_device, volunteer, volunteer_hours, hotspot, fridge, studio_asset`.
The older `DELETE` addresses (for example `/api/admin/stories/:id`) still work and now go to the trash.
Audit log and ledger rows can never be deleted. API keys are revoked, social accounts disconnected and backups deleted directly (security / storage).

## v1.05

| Method | Path | Notes |
|---|---|---|
| GET | `/api/public/icon/:size` | App icon from the uploaded logo (16, 32, 48, 180, 192, 512), or the default leaf |
| POST | `/api/admin/branding/logo` | New optional `local` object: logo, icons and favicon prepared in the admin's browser. Used when the AI service is offline; every file is checked to be a real PNG / ICO |
| POST | `/api/auth/login` | The website sends `portal: "public"`; administrators are refused there and must use `/admin` |

## v1.06

| Method | Path | Notes |
|---|---|---|
| GET | `/api/admin/setup-check` | Any admin. `{ checks: [{ key, ok, need, page, fix }], ready, total, missing_required }` for ai_service, email, assistant_ai, sms, whatsapp, domain |

## v1.07 — website content (needs the admin `cms` permission)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/public/site?lang=&preview=1` | `preview=1` shows drafts only to a signed-in content manager (`preview: true` in the answer). Slides include `alt` and `focus`. `content.layout` = `{ order: [...], sections: { key: { enabled, background, align } } }` |
| GET | `/api/admin/cms?lang=` | Also returns `drafts` (this language) and `draft_keys` (all languages) |
| PATCH | `/api/admin/cms/:key` | `{ value, lang?, draft: true }` saves a draft; without `draft` it publishes at once (as before) |
| POST | `/api/admin/cms/:key/publish` | Publishes the saved draft of that section (`{ lang? }`) |
| POST | `/api/admin/cms/:key/discard` | Throws the draft away |
| POST | `/api/admin/cms-publish-all` | Publishes every draft in every language |
| GET | `/api/admin/cms/:key/revisions?lang=` | Last 30 published versions |
| POST | `/api/admin/cms/:key/restore` | `{ revision_id, lang? }` puts that version back as a draft |
| PATCH | `/api/admin/slides/:id` | Also accepts `alt` and `focus` (`center`, `left`, `right`, `top`, `bottom`) |

## v1.08

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/api/org/stories` | provider or NGO member | The organisation's own stories with their review status |
| GET | `/api/admin/plans` | admin with `settings` | Billing plans, used by "Change plan" in Organisations |

Changed behaviour: `POST /api/ngo/requests` and `POST /api/ngo/pickups/:id/picked_up` refuse food past `best_before` (400). `picked_up` returns 429 after 5 wrong handover codes in 15 minutes. Status changes that lost a race return 400 ("This pickup was already updated"). `POST /api/billing/verify` returns 400 when the Razorpay key secret is not configured.

## v1.09 — remove text from a slide photo (admin `cms` permission)

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/api/admin/slides/:id/text-boxes` | — | `{ boxes: [{x, y, w, h}] }` suggestions (fractions of the image, 0–1). Needs Tesseract on the AI service. |
| POST | `/api/admin/slides/:id/remove-text` | `{ boxes: [{x, y, w, h}], save?: bool }` (1–60 boxes, covering at most a third of the photo) | Without `save`: `{ preview: "data:image/webp;base64,…" }`. With `save: true`: a new upload becomes the slide image and the old path is kept in `original_image`. |
| POST | `/api/admin/slides/:id/restore-image` | — | Puts `original_image` back. 400 when the slide was not edited. |

When the AI service is off or cannot process the image, these return 400 with a message that says what to do.
