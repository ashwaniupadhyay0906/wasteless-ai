# WasteLess AI — WAI v.1.24

**AI-based food waste prediction and smart redistribution system**
MCA project 2026-27 · Galgotias College of Engineering & Technology · Group A2-G11 · Supervisor: Ms. Kanak Tripathi

WasteLess AI helps kitchens (restaurants, college canteens, hotels, caterers) prepare the right amount of food, and sends safe surplus to nearby NGOs, shelters and volunteer groups.

- **Predict.** A demand-forecasting model learns from each kitchen's daily logs and recommends how much to prepare for the next 7 days, with an 80% range. It also uses stock-outs (real demand), weather, holidays, special days and meal slots.
- **Warn.** Kitchens get alerts before they over-prepare, when stock is close to expiry, and when a listing is about to expire. They also get a same-day "how much will be left" estimate.
- **Redistribute.** Surplus is ranked for partners by distance, capacity, urgency and verification. The best matches are notified instantly over WebSocket. If nobody responds, the next partners are notified (cascade).
- **Track.** Every pickup moves through *requested → accepted → food safety check → picked up → delivered*. The volunteer's location is shared live during the pickup.
- **Federated learning** (the supervisor's advanced feature). Each kitchen's records train a separate model and only the weights are averaged (FedAvg). Updates are clipped and can have Gaussian noise added, with an ε estimate. Honest note: all training runs on the WasteLess server, where the daily logs are stored, so this protects kitchens from each other and from the shared model, not from the server. Secure aggregation is a server-side simulation (masks are generated on the server).
- **Admin controls everything.** That covers users, organisations, documents, complaints, the whole website (CMS) in 3 languages, logo and branding, translations, holidays, security, software updates, settings and backups.
- **Three languages, five themes.** English, हिन्दी and Hinglish across the website and every panel. Themes are light, dark, night, high contrast and system.

The current version (**WAI v.1.17**) is shown in the website footer and in every panel. Users see "What's new" once after each update. Versions go up by 0.01: v.1.00 → v.1.01 → v.1.02 …

## What's new in WAI v.1.24

- **How to run:** see [RUN-GUIDE.md](RUN-GUIDE.md) (step by step, Hinglish).
- AI assistant answers are streamed: `POST /api/assistant/chat/stream` (Server-Sent Events: `start`, `delta`, `done`, `error`) for Anthropic, OpenAI and Gemini. `AI_PROVIDER_BASE` can send provider calls through your own proxy.
- Sign-in place: `login_events.location` and `sessions.location` (additive). Filled from a local MaxMind-format file (`GEOIP_DB`, default `data/geoip-city.mmdb`, e.g. the free DB-IP "IP to City Lite") or, with `GEO_HEADERS=on`, from Cloudflare / Vercel / CloudFront headers. Nothing is guessed.
- The login response has `previous_login` (time, place, device) for the success screen.
- Notification titles saved in English are translated when shown.

## What's new in WAI v.1.23

- Account pages (Notifications, Security & preferences, My profile) and the admin sign-in now follow the reference designs closely; all data still comes from the API (no sample numbers).
- My profile: new optional user fields `city`, `state`, `country`, `date_of_birth` (additive columns; PostgreSQL mirrored). `PATCH /api/profile/me` accepts them; a date of birth must be a real past date.
- A floating *Notification Sound ON / OFF* switch (same setting as the bell) sits next to the assistant button.

## What's new in WAI v.1.22

- **Size and theme per area:** at 100% browser zoom the panels look like the designs (what used to need 80%). `Ctrl +` / `Ctrl −` and *Screen size* (theme menu) change only the area you are in — website, admin or dashboard — and nothing else. Each area keeps its own theme (`wl_theme_site`, `wl_theme_admin`, `wl_theme_panel`).
- **Admin sign-in** (`/admin`): split screen, Light / Dark / System, *Remember me* (14 days), 6-box two-step code, forgot / reset password (email code when email is connected, otherwise a request to other admins), locked screen with countdown (HTTP 423 after 5 wrong passwords, 15 minutes), tries left. **Google sign-in** shows only when `oauth_google` client ID and secret and `PUBLIC_URL` are set; redirect URI `PUBLIC_URL/api/auth/google/callback`. It was not tested with real Google credentials.
- **Notification engine:** categories, priorities, titles; per-person read / important / hidden (`notification_state`); `GET /api/notifications` (filter, category, from/to, q, paging), `/unread-count`, `/sidebar-counts`, `PATCH /:id/read|unread|important`, `PATCH /read-all`, `PATCH /read-section`, `DELETE /:id`, `DELETE /clear-all`, `POST /bulk`, `GET|PATCH /preferences`. Live over the existing WebSocket; sound made with the Web Audio API (no sound file, no outside address).
- **Account Security Center** and **My profile** (`/api/account/*`, `/api/profile/*`). Email / phone codes work only when email / SMS is connected in Integrations.
- **AI assistant:** conversations, retry, feedback, files (`/api/assistant/upload`: CSV, TSV, XLSX, text PDF, TXT/JSON; photos via the AI service OCR), usage records (`ai_usage`), admin **AI control center** (`/api/admin/ai-center`). Without an AI key the built-in engine answers from real records; nothing is made up. Answers are not streamed.
- New tables: `notification_state`, `notification_preferences`, `notification_delivery_logs`, `login_events`, `verify_codes`, `ai_conversations`, `ai_usage`, `ai_feedback`; new columns on `notifications`, `users`, `chat_messages`. All additive; PostgreSQL schema mirrored.

## What's new in WAI v.1.21

- **Today's kitchen:** real kitchen tasks (person, due time, priority; the person is notified), a quality checklist that can be copied from the last day, a status per menu item (planned → preparing → prepared → served), a prep timeline, team notes and a daily summary built from the day's records. Menu items can have a photo that only the organisation can see.
- **Provider overview:** pickup map of active pickups (partner locations only). **Verification & support:** progress steps, tabs, and the kitchen's food-safety inspections.
- **Admin:** overview charts (user growth, weekly delivery success, recent donations); announcements with title, channels and *send later* (a minute job sends due ones); language progress and a translation review queue (editing a translation clears its review); host monitoring (CPU, memory, disk; samples kept in memory for 2 hours) and last run of each background job; integration setup steps and a delivery log with addresses masked; food-safety inspections (schedule, inspector, result and score); emergency response teams and resource requests; donor-offer map and sources; city food sources and alerts; countries and cities side by side; AI Studio intro and templates gallery.
- **Honest limits:** a channel is shown as *connected* when its keys are saved — it is only proven after a test message is delivered. SMS, WhatsApp, e-mail, live payments, AI providers and POS still need real keys from their providers; none were available while building this release, so none of them was tested end to end.
- New tables: `kitchen_tasks`, `prep_status`, `kitchen_notes`, `inspections`, `emergency_teams`, `emergency_requests`; new columns on `food_items`, `announcements`, `translations`. All additive (no destructive migration); PostgreSQL schema mirrored.

## What's new in WAI v.1.20

- Every panel (admin, food provider, partner, volunteer) follows the reference designs in the project's own colours: line icons (Lucide, ISC licence, bundled at build time), compact KPI rows, pill tabs with counts, page buttons on the right, side columns for alerts and AI suggestions, three-chart rows and a quick-actions bar.
- Long tables have pages; list pages show a details panel for the chosen row.
- Default screen density is now Comfortable (100%). Admin → Appearance can still set Compact or Dense.
- Admin → Design & theme: corner roundness, shadows and spacing presets.
- All numbers on the new blocks come from real records. Where there is no data yet, the block says so instead of showing sample numbers.
- `react-icons` is a new build dependency (`npm install` before `npm run build`); the built `public/app/app.js` already contains it.

## What's new in WAI v.1.19

- **Inventory:** suppliers, purchase orders, receiving into batches (batch no., price, supplier, storage place), a stock-movement ledger that is never edited, stock value and minimum-level alerts, using part of a batch.
- **Containers:** QR labels, scanning (camera where the browser supports `BarcodeDetector`, otherwise type the code), issue with a return date, return with condition, cleaning, damaged, lost/found, retire, full history, overdue list.
- **Pickup requests:** give part of a listing (the rest stays listed), decline with a reason, reschedule before best-before.
- **Special days and menu:** end date, category, expected demand change, repeat yearly; item edit with price, serving size and description.
- **Receipts:** cancel with a reason (kept, never deleted; the public QR shows it was cancelled); template with footer and a typed "authorised by" line. No signature image is generated.
- **Recalls:** severity, status, closing note, evidence files visible only to the people involved.
- **Stories:** category, consent checkboxes, up to 4 private photos until an admin publishes; admin note when not published.
- **Billing:** promo codes, GST (default 18%, set `gst_percent`, `seller_name`, `seller_gstin` in Integrations → Billing), GST invoice PDF for paid plans, usage and plan limits. Online payment still needs your Razorpay keys; without them the page says so.
- **Organisation profile:** legal and tax details (GSTIN, FSSAI, PAN masked), agreements with date, person and version.
- **Support:** customer rating after solving; admin internal notes, assignment and average rating.
- **Notifications:** mute phone/email alerts by group (food safety cannot be muted). **Mess RSVP:** cut-off hour and extra-to-cook %.
- Database changes only add tables and columns; nothing is deleted. `db/schema.postgres.sql` has the same changes.

## What's new in WAI v.1.18

| Area | Change |
|---|---|
| Sign-in (fix) | Admins and partners now have separate sessions in one browser. Admin sign-in (`/admin`) sets its own cookie `wl_asid` and opens the admin app at **`/console`**; kitchens and partners keep `wl_sid` and `/app`. An admin session is refused in `/app` and a partner session in `/console`. The apps send `X-WL-Realm`; plain links and images are matched by the page they came from or by `/api/admin/` paths. After updating, admins sign in once more. "View as" now opens the partner view in a new tab and the admin tab stays signed in. |
| Website chat (fix) | The website chat widget always runs as a visitor (`X-WL-Realm: public`), so it never shows an admin's or a kitchen's chat history. |
| Browser zoom | Chrome remembers zoom per address (host and port), so all pages on `localhost:3000` share it; the app cannot change that. To zoom the admin separately, open it at `http://127.0.0.1:3000/admin` and the website at `http://localhost:3000`. In production, put the admin on its own subdomain. |
| Panel style | Colours from the design brief (light: background `#F3F8F4`, cards white, primary `#258A35`, lime `#A5F15B`; dark: background `#071F19`, cards `#10382D`). Every page has a banner with its icon, a one-line description and what it is for (text only, no figures). KPI cards show the icon on the left; tabs are pills; main buttons are green. Styles in `public/css/v118.css`; Admin → Appearance styles still apply on top. |
| Page layouts | Every page follows the reference designs in the project's own colours: banner, KPI cards, pill tabs, donut/bar charts (`web/src/ui/blocks.jsx`), quick-actions bar. All figures come from the organisation's own records; computed values carry an "estimate" tag. Provider pages were rebuilt (Overview, Today's kitchen, Daily food log, AI forecast, Prep list with inventory match and shopping list, Special days with calendar, Inventory with expiry tabs, Surplus listings, Pickup requests with status tabs, Menu items, Reports with tabs, Impact with estimates, Organisation profile with completeness). Partner, support, notification and admin pages got summary cards and tabs. `/api/provider/summary` adds `pickups` and `estimate`; `/api/provider/impact` adds `estimate`, `by_month`, `by_partner`, `recent` (estimates use Platform settings → impact factors). |
| Safety | Listings: `pickup_end` must be before `best_before`, and `pickup_start` before `pickup_end` (checked on the server). Inventory: expired batches cannot be donated. Daily log: sold + wasted cannot exceed prepared. |
| Support | "Report a problem": a ticket can carry the previous page, browser, screen size and app version (tick box, on by default). No screenshot and no form data are sent. |
| Account pages | Staff accounts: team summary, choose staff or manager when adding (new staff passwords follow the normal password rules). Security & preferences: summary cards; a hidden username box stops the browser putting the saved email into "Answer 2". Trash: summary cards and tabs by type. |

## What's new in WAI v.1.17

| Area | Change |
|---|---|
| Website footer | “Website developed by Ashwani Upadhyay” next to the copyright. Admin → Logo & branding → **Developer credit** turns it on or off and edits the text, name, role, email, mobile number and link (`https://` only). Only filled fields are shown; when it is hidden, none of these details are sent to the website. Stored in the `branding` setting (`credit`), kept when branding is reset. |

## What's new in WAI v.1.16

| Area | Change |
|---|---|
| AI forecast | Fixed: after a gap in logging the page was empty. The model needs at least 4 of the last 7 days; items without them now get status `need_recent` and the page shows a message with a link to the Daily food log. |

## What's new in WAI v.1.15

| Area | Change |
|---|---|
| NGO · Pickup schedule | Professional calendar (`web/src/pages/v114/calendar.jsx`): Month, Week and Agenda views, status colours (Waiting, Scheduled, On the way, Delivered) with a legend that filters, a details panel for the chosen day or pickup, and a phone layout with dots. `GET /api/ngo/schedule?all=1` also returns waiting and delivered pickups of the last 120 days; the list view is unchanged. |

## What's new in WAI v.1.14

| Area | Change |
|---|---|
| Kitchen | Getting-started checklist on Overview; quick food log card for phones; photo on a surplus listing; pickup timeline with times; weekly email report (opt-in in Reports, sent Monday after 8:00 only when email is connected); QR code on the impact certificate (written to the ledger, checked on `/verify`); blank CSV template in Import. |
| NGO | Map view of nearby surplus; My pickups tabs (Active / Waiting / Done / All); month calendar in Pickup schedule; volunteer email and edit; report presets; “Stopped serving — confirm” on recalls; days out and a Remind button for containers; badge percentages. |
| Admin | Plans and monthly prices form (Integrations → Payments); restore a backup (super admin, type RESTORE; a safety backup is made first, the restore is applied at the next start by `server/db.js` from `restore-pending.json`); complaint assignment with an answer-time timer (food safety 24 h, no-show / late / behaviour 72 h, other 120 h); Overview range 7 / 30 / 90 / 365 days with expiry alerts; valid-until date on documents with a reminder 30 days before. |
| Every account | Staff: make manager / staff, remove to the trash (at least one manager stays). Notifications: All / Unread, mark one or all read. The top bar shows the full name, same as the sidebar. |
| Security | NGO surplus list no longer carries handover-code fields. Leaflet 1.9.4 (BSD-2) is served from `public/vendor/leaflet`, so `unpkg.com` was removed from the content security policy. Map tiles still come from OpenStreetMap and need internet. |
| Database | New columns (added automatically at start): `surplus_listings.photo`, `organizations.weekly_report`, `complaints.assigned_to`, `org_documents.expires_on`, `volunteers.email`; new table `recall_acks`. Nothing is dropped. |

## What's new in WAI v.1.13

| Area | Change |
|---|---|
| Preloaders | All 12 redrawn after the design reference (gradient leaves, glow, glossy shapes, the site name inside the rings). Every shade, glow and the backdrop are made from the style and theme colours (`public/css/preloader.css`), so switching style or theme recolours them. Fixed: Sprouting Leaf's left leaf was moved by a website rule with the same class name. |

## What's new in WAI v.1.12

| Area | Change |
|---|---|
| Appearance — styles | **12 styles**, each with its own layout as well as colours (`public/css/styles.css`, `public/css/layouts.css`): **floating** sidebar and header — Premium Gold, Glass, Ocean Calm; **icon rail** that opens on hover or keyboard focus — Soft Minimal, Midnight Neon; **top menu** with drop-down groups — Warm Saffron, Bento Grid; **two-level menu** (group icons + pages) — Clean Corporate; own-shape **sidebars** — Classic Green, Royal Ivory (ivory sidebar, gold edges, serif), Nature Earth (wide, pill menu), Compact Pro (narrow, one-line menu, tight spacing). Each style also has its own welcome banner, cards and menu highlight; Bento Grid lays dashboard numbers out as tiles. Layouts apply only on screens wider than 920 px; phones and small tablets keep the drawer menu. Checked: 12 styles × 4 themes × English/Hindi × 4 widths on 5 pages, and every panel page in six layouts at 1440, 1024 and 390 px — no sideways overflow; menus tested with mouse and keyboard. |
| Appearance — preloaders | **12 new preloaders** after the design reference (Sprouting Leaf, Filling Bowl, Lifting Cloche, Pulse Rings, Dual Arcs, Three-dot Wave, Orbit, Breathing Logo, Soft Blob, Rising Bars, Water Ripple, Shimmer Line), pure CSS/SVG. Admin → Appearance → Preloader: choose, **See full screen**, speed (slow / normal / fast), and the site name under the animation (switch). Colours follow the style and theme; still picture when the device has animations turned off. |
| Fix | *Daily food log* pushed the page sideways on 1024 px screens (the page and card grids could grow with a wide table); now the table scrolls inside its card. |

## What's new in WAI v.1.11

| Area | Change |
|---|---|
| Forgot password | Four ways: **security questions** (set in Security & preferences; answers stored as scrypt hashes; 5 wrong tries lock for 30 minutes), **6-digit code by email**, **6-digit code by SMS** (codes hashed, valid 10 minutes, 5 tries, never logged), and **Ask the administrator** (Admin → Password resets → *Email the link* sends a one-time 24-hour link to the registered email, plus an SMS note when SMS is connected). Email/SMS options show as unavailable until connected in Integrations. The same answer is given whether or not an email is registered (except the question step, which has to show the account's questions). |
| Security | A password change or reset now signs out every device and makes older API (bearer) tokens invalid; reset links follow the normal password rules. |
| Customer support | New **Support** page in the kitchen and NGO panels (problem, subject, details, my tickets, replies). Admin → **Support inbox**: urgent food-safety tickets first, reply + status; the answer is emailed when email is connected and always shows in the panel. A help article that matches is added automatically — never for payments, documents, food safety or account questions. The website contact form also opens a ticket. |
| Appearance | Admin → **Appearance**: 6 styles (Classic Green, Premium Gold, Soft Minimal, Warm Saffron, Glass, Clean Corporate) for every panel and the website; screen density Comfortable / Compact / Dense (Dense looks like 80% browser zoom on screens 1100 px and wider; phones stay full size); 12 preloaders with *once per visit* (default), *every page load* or *off*. Checked: 6 styles × 4 themes × 5 pages × 2 sizes × English/Hindi, no sideways overflow. |
| Sign-up | Country → State → City / town for every country (data: Countries States Cities Database, ODbL — see `public/geo/README.txt`), *Not in the list* to type a town. **Use my current location** finds the nearest town in that list (no outside service) and fills country, state, city and address. |
| Login | Split sign-in window with a brand panel on wide screens; eye button in every password box (website, admin sign-in, panels). |
| Admin | Verifying an organisation with no document asks *Verify anyway?*; new *Approve only* button. Website About: Technology and Team cards removed. |
| Fixes | Website forms failed with "Security check failed" when an admin was signed in on the same browser; clicking the "Allergens & tags" label ticked *Contains nuts*; Chrome filled the admin email into staff/API-key fields; favicon/icons fall back to the uploaded logo when the AI service was offline, and the website picks up a new logo without a reload; city names get a capital letter; invite and RSVP links show the full address and warn about localhost; "0k kcal"; route plan no longer spins forever; duplicate *Share a story* card removed from the profile; AI forecast page crash for an item with no forecast days. |

## What's new in WAI v.1.10

| Area | Change |
|---|---|
| Website on phones | While the cookie notice is showing, the hero reserves room for it, so *Get Started* and *See how it works* stay visible above it (checked at 320×568, 360×640, 360×740, 390×844, 412×915). |
| Admin | Setup checklist has a line for **Remove text from slide photos**: ready when the AI service runs with OpenCV; a note says when Tesseract is missing (needed only for *Find text automatically*). The AI service `/health` now reports `image_tools`. |

## What's new in WAI v.1.09

| Area | Change |
|---|---|
| Panels on phones | Fixed a v1.05 CSS rule that kept a 284 px sidebar column on phones, so pages were squeezed and pushed sideways. All 102 panel pages checked at 320, 360, 768 and 1440 px: no sideways scrolling. Title and buttons in the top bar wrap onto two lines; card headings, forms and long buttons wrap. |
| Website on phones | Hero sized to the screen (`svh` units): phones show badge, headline, text and both buttons on the first screen; tablets put the forecast beside the text; laptops fill the window. No sideways scrolling at 320 px; language menu shows EN · हि · HG on narrow screens; cookie notice moved clear of the assistant button; bigger tap targets in the footer. |
| Website content | **Remove text** on each slide: draw boxes over the text (or press *Find text automatically* for suggestions), *Preview*, *Save to slide*; *Restore original* brings back the first photo. Works well for captions and watermarks; large headlines or buttons drawn into a design leave smudges, so use a clean photo for those. Needs the AI service with OpenCV (`npm run setup-ai` installs it); *Find text* also needs [Tesseract OCR](https://github.com/tesseract-ocr/tesseract) installed on that computer. Drawing boxes works without Tesseract. |
| Integrations | New automatic tests run our SMTP client against a local SMTP server, decrypt a real web-push message with an independent RFC 8291 implementation and check the VAPID signature, check webhook HMAC signatures, the SMS webhook provider and Razorpay signatures. This proves our side; your Gmail/Twilio/WhatsApp/Telegram/Razorpay accounts still need your keys and the *Test* buttons. |
| Database | `db/schema.postgres.sql` now includes the 43 columns added by later versions (as `ALTER TABLE … ADD COLUMN IF NOT EXISTS`), is generated from the code (`node scripts/pg-schema.mjs`), and `npm run export-postgres` no longer silently drops those columns. Checked on PostgreSQL 16 with real data (66 tables, every row count equal). A new test keeps the two schemas in step. |

## What's new in WAI v.1.08

| Area | Change |
|---|---|
| Pickups | Accepting food and reserving the listing happen in one transaction with status checks, so two partners can never get the same food. A unique index stops duplicate requests for one listing (skipped with a warning if an old database already has duplicates; nothing is deleted). |
| Pickups | Expired food (past best-before) cannot be requested or collected. Handover codes are compared in constant time; 5 wrong codes in 15 minutes lock the pickup (HTTP 429). Delivered can be recorded only once, so meals are never counted twice. |
| Billing | `/api/billing/verify` needs the Razorpay key secret; without it payments are refused. Admins can change an organisation's plan. |
| Partner panel | New **Food recalls** page (only recalls that really reached this partner) and **Share a story** (admin reviews before publishing). |
| Kitchen panel | **POS item names** mapping card on the POS page. |
| Privacy wording | Website, FAQ, privacy text, the kitchen profile checkbox, ML pages and this README now say plainly that training runs on the WasteLess server where logs are stored. Secure aggregation is labelled *simulated on the server*. Old built-in sentences in a running database are replaced once; text an admin wrote is not touched. |
| Database | New indexes `idx_requests_listing`, `idx_listings_org`, `uq_request_listing_partner`. No table or column is removed. |

## What's new in WAI v.1.07

| Area | Change |
|---|---|
| Website | New premium home page (dark emerald and lime): hero photo slideshow (2 s, fades, pauses on hover), live AI forecast card, live numbers bar, route illustration, features, AI forecasting chart, impact, live map, Try the AI, ways to join, stories, about, FAQ, contact, call to action. |
| Website | Real data only. Meals, rescues and partners are counted from delivery records; kg and CO₂e are labelled *estimate* and link to the method. No data → "Data not available yet". Stories show only when reviewed stories exist. |
| Website | Dark, light, night and high-contrast themes change the whole page. Checked at 320, 360, 390, 430, 768, 1440 and 1920 px with no sideways scrolling, and an automatic WCAG contrast check with no failures. |
| Admin → Website content | **Sections & order**: show or hide each section, change the order, background (automatic, plain, tinted, glow) and alignment. The hero always stays first. Hidden sections also leave the menu. |
| Admin → Website content | Every section: **Save draft → Preview draft → Publish**, **Discard draft**, **History** (bring back any of the last 30 published versions as a draft), **Publish all**. Drafts are visible only to admins with website rights (`/?preview=1`). |
| Admin → Website content | New sections: Features, AI forecasting, Join the network (call to action); About value cards; footer tagline. Button links: section (`#faq`), page (`/donate`), `signup`, `login` or an `https://` address. Slides: alt text and phone focus point. |
| Database | New tables `site_drafts` and `site_revisions`; new columns `slides.alt` and `slides.focus`. Added automatically on start; nothing is removed. |

## What's new in WAI v.1.06

| Area | Change |
|---|---|
| Setup | `npm start` starts the Python AI service too. `npm run setup-ai` installs it once (own `.venv`). On Windows, double-click `start-windows.bat`. |
| Admin | Setup checklist on the overview: AI service, email, AI assistant key, SMS, WhatsApp, live website, each with a link to finish it. |
| Quality | All 99 panel pages were opened with real data and the AI service running: no errors. AI Studio posters (English and Hindi), PDF, Word, PowerPoint and video were generated. |

## What's new in WAI v.1.05

| Area | Change |
|---|---|
| Website | New home page: two-row header, split hero with quick actions, and every menu item scrolls to its section on the page (no side panel). Theme button with menu, language menu, suggested questions open the assistant. |
| Website | No admin entry on the website. Admins sign in only at `/admin`; the website login sends `portal: public` and is for kitchens and NGOs. |
| Panels | Open grouped sidebar with a profile card and log out; top bar with page search, theme, language, notifications and account menu. |
| Dashboards | Welcome banner and coloured KPI cards on admin, kitchen and NGO dashboards. |
| Branding | Logo upload removes a plain background, trims it and makes favicon.ico and all app icons in the browser, so it works without the AI service. Icons are served at `/api/public/icon/:size`. |

## What's new in WAI v.1.04

| Area | What you get |
|---|---|
| Trash | **Delete → Trash (30 days) → Restore** in every section. Restore brings back everything that was removed with the item, with the same ids. Only a super admin can **Delete forever** or **Empty trash**; older items are cleaned up automatically |
| Warnings & Undo | Before deleting, the dialog lists what goes with it (people, logs, listings…). An **Undo** button appears right after |
| Kitchen & NGO trash | Managers restore their own menu items, events, recipes, sensors, hotspots, volunteers and hours |
| Bulk actions | Tick rows to approve, suspend, publish, resolve, verify or move many items to the trash at once |
| Right process per section | Cancel (listings, pickups, donor offers), suspend (people), approve / reject (documents, complaints), never delete (audit log, ledger), reset to default (settings) |

## What's new in WAI v.1.03

| Area | What you get |
|---|---|
| Admin sign-in | Administrators sign in only at `/admin`; the public login is for partners |
| Downloads | **Download** on every panel (admin, kitchen, NGO): branded A4 **PDF report**, **PNG image**, or **Excel (.xlsx)**. Each section card has its own **Export** too |
| Management | Cancel unsafe listings and fake donor offers (the kitchen / NGO is told why), reply to and delete messages, delete stories, edit sponsors, search organisations, filter the audit log |
| Layout | Summary strips, status chips and a "Needs your attention" section across the admin panels |
| Production check | `BASE_URL=https://your-domain ADMIN_EMAIL=… ADMIN_PASSWORD='…' npm run prod-smoke` runs 10 read-only checks on the live site |

## What's new in WAI v.1.02

| Area | What you get |
|---|---|
| **AI assistant** | ✦ chatbot on every panel and on the website. It answers questions, opens pages and does tasks after you confirm (e.g. list 20 meals). It also takes voice input and reads answers aloud. It works without an AI key (built-in EN/HI/Hinglish engine). With a Claude, GPT or Gemini key it uses that model with tool calling. |
| **AI Studio** | A prompt-driven editor for posters, AI images, animations, AI videos, PDF, Word and PowerPoint. Edit by prompt: "crop to square, brighter, add our logo", "trim to 15 s, make it a reel, add music". Every edit is a new version. Numbers come from real records. |
| **Social media & ads** | Connect Facebook, Instagram, Threads, LinkedIn, YouTube, X, Telegram and Pinterest by token or login. Write once with an AI caption and publish now or schedule, with an approval flow. Tracked short links count clicks and sign-ups. Referral links for every organisation. Meta ads can be created, launched, paused and their results read. Google and LinkedIn campaigns are prepared as briefs. |
| **Multi-country, multi-city** | Countries (currency, time zone, privacy law), cities (live / coming soon, per-city matching rules), waiting list, city comparison and holidays per country. Admin roles: country admin, city admin, Food Safety Officer, marketing. Admins can add languages, including right-to-left ones. |
| **Pickups & trust** | 4-digit handover code, delivery photo and GPS, live tracking with ETA, multi-pickup route plan. Tamper-proof SHA-256 ledger with public `/verify`, transparency report, 80G receipts and volunteer certificates (with QR codes), and a food safety score. Also recalls with batch tracing and a read-only inspector view. |
| **Social impact** | Donate food from homes, weddings and langars without an account (`/donate`). Hostel "kal khaunga" RSVP (`/rsvp`), community fridges, hunger hotspots, emergency / disaster mode and the zero-waste chain (people → animals → compost / biogas). Also nutrition totals, badges, leaderboard, sponsors and reusable containers. |
| **AI forecasting** | What-if simulator, "Why?" explanation, unusual-entry alerts, waste causes, menu and price ideas, freshness check, morning briefing and a Monday coach. Federated learning adds personalised and hierarchical FL (city → country → global), secure aggregation (simulated on the server), a privacy budget (ε) and a research comparison with an anonymised dataset export. |
| **Website** | Live impact map, ticker, "Try the AI", impact calculator, leaderboard, cookie notice and emergency banner. Registration is by country and city, with a waiting list. |
| **Alerts & reach** | Phone push notifications (Web Push), email (SMTP), SMS (Twilio / Fast2SMS / MSG91), WhatsApp Cloud API and Telegram. SMS commands (`SURPLUS 20 dal chawal`) and missed-call / IVR. |
| **Integrations** | API keys with scopes, signed webhooks, OpenAPI docs (`/api-docs`), POS sales and IoT (smart scale, bin, thermometer — see `docs/IOT.md`). Also Excel/CSV import. |
| **Platform** | Plans and Razorpay payments, white-label and feature switches. Daily backups with an optional S3 / R2 copy, plus monitoring. "View as user" (read-only, audited), export / delete my data, a help center and a welcome tour. Also a larger-text option and an Android TWA guide (`docs/ANDROID.md`). |

**Honest notes for v1.02**
- Nothing that talks to an outside service was tested live here: AI models, image/video generation, social posting, ads, SMS, WhatsApp, email, Telegram, Razorpay and the holiday API. The sandbox had no internet, so only the code paths and error handling were tested. Each one needs your own keys in Admin → Integrations.
- Posting needs each platform's developer app. Meta and LinkedIn must review the app first, and X needs a paid API plan. WhatsApp does not allow posting to Status or Channels from other apps.
- The runtime database is still SQLite. `npm run export-postgres` + `db/schema.postgres.sql` move the data to PostgreSQL (validated on PostgreSQL 16).
- CO₂, water and nutrition figures are estimates from standard factors (set by the admin). Festival dates must be checked every year.
- Video edits need `ffmpeg` (included in the Docker image). Hindi text in PDFs, posters and videos needs the Python service.

---

## Technology

| Layer | Used here |
|---|---|
| Frontend | HTML5, CSS3, JavaScript; **React 19** dashboards (bundled with esbuild); responsive, installable PWA |
| Backend | **Node.js 22** HTTP server with an Express-style router (`server/lib/http.js`); REST API + **WebSocket** (`ws`) for live updates |
| Database | **SQLite** (built-in `node:sqlite`) at runtime; the same schema for **PostgreSQL** in `db/schema.postgres.sql` (validated on PostgreSQL 16) |
| AI service | **Python**: Starlette + Uvicorn (the ASGI core that FastAPI is built on), **Pandas**, NumPy, **scikit-learn**, SciPy, Pillow |
| Maps & APIs | Leaflet + OpenStreetMap (live map), Google Maps directions links, **Open-Meteo** weather (free, no key), browser Geolocation |
| Security | scrypt passwords, HttpOnly cookie sessions + CSRF tokens, TOTP two-step verification, lockout, rate limits, CSP and security headers, audit log |

**Honest notes.** I built the server on Node's own `http` module with an Express-style router, not on the Express package. The dashboards are React (a single-page app), not Next.js. The Python service uses Starlette directly. That is the same request/response layer FastAPI uses, without FastAPI's extra validation layer. These choices keep the install to zero packages on the Node side.

---

## Run it

Requires **Node.js 22.13+** and, for the AI service, **Python 3.10+** ([python.org](https://www.python.org/downloads/); on Windows tick *Add python.exe to PATH*).

**Windows, easiest:** double-click `start-windows.bat`. The first time it installs the AI service (a few minutes, needs internet), then starts everything.

**Any system, step by step:**

```bash
# 1. Once: install the AI service (creates ai-service/.venv)
npm run setup-ai

# 2. Once: create the first administrator (super admin)
npm run create-admin -- --email you@example.com --password "a-strong-password1" --name "Your Name"

# 3. Every time: start the website, the dashboards and the AI service together
npm start                      # → http://localhost:3000   (admin: http://localhost:3000/admin)

# Automated tests (throw-away database). With the AI service: TEST_AI_URL=http://127.0.0.1:8001 npm test
npm test
```

When the window shows `AI service running`, forecasts, AI Studio and the logo tools use Python. Without Python the website still works: forecasts use the built-in JavaScript model, and AI Studio asks for the AI service. To run the AI service somewhere else, set `AI_SERVICE_URL`; to never start it, set `AI_AUTOSTART=off`.

**Email (password reset and alerts):** Admin → Integrations → Email. For Gmail: host `smtp.gmail.com`, port `587`, your Gmail address as user, an [app password](https://myaccount.google.com/apppasswords) as password, and `WasteLess AI <you@gmail.com>` as from. Press **Send test**.

The React dashboard is already built (`public/app/app.js`). To change it: `npm install` (dev tools only), then `npm run build`.
After you change any text, run `npm run i18n` to refresh the translation list and phrasebooks (`i18n/src/*.tsv`).

**Getting started with real data:**
1. Kitchens and NGOs register on the website.
2. Approve them in **Admin → Approvals & users**.
3. Kitchens add menu items and fill the **Daily food log**.
4. Add holidays in **Admin → Holiday calendar**.
5. After about three weeks of logs, train the model in **ML & Analytics → Models & training**.

**Upgrading from v.1.00:** start this version on the same `data/` folder. New tables and columns are added automatically, and nothing is lost. Users log in again once, because sessions now use secure cookies.

---

## Panels and sections

| Panel | Sections |
|---|---|
| **Website** (public) | Animated hero slideshow, live forecast card, 4-step strip. Menu panels: How it works, Impact, For organisations, Stories, About, FAQ, Contact. Privacy, Terms, Food safety, What's new. Login (with two-step), Register (with consent), Forgot / reset password. Language and theme switch, announcement bar, maintenance mode |
| **Food provider** | Overview & AI alerts, Today's kitchen (same-day leftover estimate), Daily food log (waste reason, ran out + unmet demand, offline), AI forecast (weather, special days, 80% range), Prep list & ingredients (recipes), Special days, Inventory & expiry, Surplus listings, Pickup requests (live volunteer location), Menu items (meal slot), Reports, Impact & certificate, Organisation profile, Notifications, Verification & support, Staff accounts, Security & preferences |
| **NGO / partner** | Overview, Nearby surplus, My pickups (safety check, live location sharing, delivery, rating), Pickup schedule, Volunteers, Reports & impact, Organisation profile, Notifications, Verification & support, Staff accounts, Security & preferences |
| **Admin** | Overview, Approvals & users (unlock, sign out devices), Organisations, Listings & pickups, Stories, Messages, Complaints, Documents, Password resets, **Security centre**, Reports, Live map, **Website content (CMS, EN/HI/Hinglish)**, **Logo & branding**, **Languages**, **Software updates**, Announcements, **Holiday calendar**, Platform settings, System health & backup, Audit log, Administrators, Security & preferences |
| **ML & Analytics** (admin) | Models & training (AI service status, weather refresh), **Backtest & comparison** (6 models), Data quality, Forecast vs actual (drift), **Recommendation adherence (A/B)**, Waste & redistribution, Explainability, Privacy & automation, Experiments lab |

**Admin roles:**
- Super admin: everything.
- Verifier: approvals, organisations, documents and resets.
- Moderator: stories, messages, complaints and announcements.
- Content manager: website, branding, translations, holidays and software updates.
- Analyst: ML, reports, map and holidays.

**Organisation roles:** Manager and Staff.

---

## Releasing a new version

1. **In code:** bump `APP_VERSION` in `server/releases.js` and add an entry at the top of `SYSTEM_RELEASES`. You can include `titles: { hi, hinglish }` and `text_hi` / `text_hinglish` on items. It is published on start-up.
2. **From the dashboard:** go to **Admin → Software updates → Write release notes**. The next version is pre-filled (current + 0.01), and you can add Hindi and Hinglish text. Publishing notifies every user, both live and in the bell.

---

## Project structure

```
server/
  index.js            HTTP server, security headers, routing, live WebSocket, background jobs
  bootstrap.js        database upgrades + default website content (3 languages) + built-in release notes
  content-i18n.js     Hindi / Hinglish default website content
  i18n.js             server-side translation of errors and notifications
  live.js             WebSocket hub (/ws) — notifications, listings, volunteer location, branding
  releases.js · settings.js · config.js · db.js
  lib/                router, auth (sessions, CSRF, JWT, TOTP), validation, matching, error log
  routes/             auth, public, common, cms, releases, provider, ngo, admin, ml, v101 → REST API
  ml/                 model.js (JS model + FedAvg), service.js (training, forecasts, alerts, analytics), ai-client.js
  services/           weather.js (Open-Meteo), jobs.js (expiry, notification cascade)
  vendor/ws/          WebSocket library (MIT), bundled so no install is needed
ai-service/app.py     Python AI service: training (FedAvg / central), forecasts with quantile ranges,
                      backtesting of 6 models, logo background removal + favicon/app icons
web/src/              React dashboards (App, pages per panel, ui kit, i18n, theme, live, api)
public/               website (index.html, js/landing.js, css/landing.css), app.html + app/app.js, sw.js, icons
i18n/                 phrases.json (all text), hi.json, hinglish.json, src/*.tsv (editable sheets)
db/                   schema.sql (SQLite, 35 tables), schema.postgres.sql (generated, PostgreSQL 16 tested)
scripts/              create-admin, build (esbuild), i18n-extract / i18n-build, pg-schema
tests/api.test.js     21 end-to-end tests
docs/API.md, docs/DESIGN.md
```

## Deploy (go live)

- **Docker Compose:** `cp .env.example .env`, set `JWT_SECRET` and `PUBLIC_URL`, then run `docker compose up -d`. This starts the website and the private Python AI service. Then run `docker compose exec web npm run create-admin -- …`.
- **Render:** push to GitHub, then *New → Blueprint*. `render.yaml` creates the web service with a persistent disk, plus a private Python service. Run `npm run create-admin -- …` in the Render shell, and set `PUBLIC_URL`.
- **Always:**
  - Use HTTPS, `NODE_ENV=production` and a long random `JWT_SECRET`.
  - Turn on **Require two-step verification for administrators** in Platform settings.
  - Download a backup regularly.
