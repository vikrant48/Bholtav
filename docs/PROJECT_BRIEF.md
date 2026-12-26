# PROJECT BRIEF – "Bhavbol" – Second-hand Marketplace (India-first)

## 1. WHAT WE ARE BUILDING

A production-grade marketplace where people BUY and SELL used products.
Mobile-first (Android + iOS apps) and also a full website. Must handle millions of users,
10M+ listings. Published on Google Play, Apple App Store, and the web (indexed by Google).

## 2. MAIN USER FLOWS

### Sign in (first thing the app asks)

Phone OTP (main), Google, Apple, email + password. Then profile setup: name, photo, default location.

### Sell flow (step-by-step wizard, auto-saves draft)

1. Choose category + sub-category
2. Fill product details – fields CHANGE by category (e.g. Mobiles: brand, model, RAM, storage,
   battery health; Vehicles: year, km driven, fuel, owners; Furniture: material, size)
   + common fields: title, description, condition, purchase year, reason for selling
3. Photos: 3–10 images
4. Video: mandatory 5–10 second video of the product
5. Price: asking price, "open to offers" toggle, optional hidden minimum price
6. Location: GPS + adjustable map pin (exact location kept private, buyers see approx ~1 km area)
7. Preview → Publish (goes through automatic moderation)

### Buy flow

1. Choose category (or search)
2. Filter: price range, distance (near me), condition, posted date, AND category-specific fields
   (brand, RAM, year, km...). Sort: nearest, newest, price low/high, relevance. List + map view.
3. Product page: photos, video, specs, approx location + distance, seller trust info
4. Either "Buy now" at asking price, OR "Make an offer" (bargaining)

### Bargaining rules (core unique feature)

- Buyer sends a price RANGE (min–max) + optional message
- Rules: max ≤ asking price, min ≥ 40% of asking price, one active offer per buyer per listing
- If buyer's max < seller's hidden minimum → auto-decline (never reveal the minimum)
- Seller can: Accept (picks a price inside the range), Counter (one price), or Decline
- Buyer can: Accept counter, Counter back, or Withdraw. Maximum 3 rounds.
- Offers expire after 24 hours
- On accept → item is "Reserved" for that buyer for 24 hours → buyer completes purchase
- Offers appear as live cards inside the chat

### After agreement

- Option A: Meet in person (safety tips, both mark completed)
- Option B: Secure pay (escrow) via Razorpay: money held → buyer confirms received
  (or auto-release after 48h with no dispute) → paid to seller. Dispute option.
- Both users rate each other → builds a Trust Score

### Other features

Chat, favorites, saved searches with alerts, price-drop alerts, push notifications,
report/block users, Trust Score + verified badges, Fair Price indicator, admin panel,
English + Hindi support, dark mode.

## 3. TECH STACK (fixed – do not change without asking)

- Monorepo: Turborepo + pnpm
- apps/mobile: Expo (React Native) + TypeScript + Expo Router + NativeWind + TanStack Query + Zustand
- apps/web: Next.js (App Router) + TypeScript – server-rendered for SEO
- apps/admin: Next.js admin panel (separate deploy)
- apps/api: NestJS (Fastify) REST API, /v1 versioned, OpenAPI/Swagger
- apps/realtime: NestJS + Socket.IO + Redis adapter (chat, offers, live updates)
- apps/worker: BullMQ background jobs (images, video, notifications, search indexing, expiries)
- packages/: shared-types, validation (Zod), api-client (generated from OpenAPI), ui-tokens, config
- Database: PostgreSQL 16 + PostGIS, Drizzle ORM (raw SQL for geo queries)
- Cache/queues/rate-limit: Redis
- Search: OpenSearch (geo + filters + text search)
- Files: AWS S3 + CloudFront CDN (MinIO locally). Video: Mux
- Payments: Razorpay. SMS OTP: MSG91 or Twilio. Push: Expo Notifications
- Infra: AWS Mumbai (ap-south-1), Docker, ECS Fargate, Terraform, GitHub Actions, Cloudflare.
  This is the target once traffic needs it; until then production runs on one free server
  (user decision, 8.27).
- Monitoring: Sentry, OpenTelemetry, Grafana/Datadog. Load testing: k6
- NO Supabase, NO Firebase as backend. Frontends NEVER access the database directly – only via API.

## 4. ARCHITECTURE RULES

- API is stateless (scales by adding servers). No in-memory sessions.
- PostgreSQL = source of truth. OpenSearch = for browse/search only, updated via events.
- Transactional outbox pattern for all events (no lost events).
- Cursor pagination everywhere (never OFFSET on big tables).
- Idempotency keys on create-offer, create-order, payment endpoints.
- Offer and order state machines enforced on the SERVER with DB constraints + row locking.
- Read replicas for heavy reads. Redis cache for hot data.
- Big tables (messages, notifications, audit_logs) partitioned by month.

## 5. SECURITY RULES (always follow)

- JWT access token 15 min + rotating refresh tokens (hashed in DB, per device, reuse detection)
- Mobile tokens in expo-secure-store; web refresh token in httpOnly Secure cookie
- Passwords: Argon2id. Rate limits on OTP, login, offers, messages, listing creation
- Check ownership on EVERY endpoint (no user can see/edit others' private data)
- NEVER send to other users: hidden minimum price, exact location, phone number
- Validate all input with Zod on client AND server
- File uploads: presigned URLs, type/size check, strip EXIF/GPS from images
- Webhooks (Razorpay, Mux): verify signature, idempotent handling
- Secrets only in env / AWS Secrets Manager. Never in code or app bundles.
- Block sharing phone numbers / UPI IDs in chat before a deal is accepted (anti-scam)
- Follow OWASP ASVS Level 2. India DPDP Act compliance (consent, data export, account deletion)

## 6. CODE QUALITY RULES (always follow)

- TypeScript strict everywhere. No "any". ESLint + Prettier.
- Clean structure: controller → service → repository. Business logic only in services.
- Every feature includes unit + integration tests. Never break previous features.
- No fake/mock code left in production paths. Mark any TODO clearly and tell me.
- Small, focused commits. Update docs when something changes.
- Work only on the current step. Do not jump ahead.

## 7. BUILD STEPS (we will do these one by one)

1. Monorepo + local setup
2. Shared packages
3. Database foundation
4. Auth API
5. Auth screens
6. Categories
7. Media upload
8. Listings API
9. Sell screens
10. Search indexing
11. Search API
12. Buy screens + SEO
13. Favorites + alerts
14. Chat
15. Offers/bargaining
16. Notifications
17. Orders + payments
18. Reviews + Trust Score
19. Moderation + anti-fraud
20. Admin panel
21. Cloud infrastructure
22. Monitoring + load test
23. Security audit
24. Store launch

## 8. DECISIONS (2026-12-19)

These decisions refine sections 1–7. Where a decision is more specific than the text above,
the decision applies.

### 8.1 Name

- App name: **Bhavbol** (renamed from "Bholtav" on 2026-12-24, user decision). Website domain:
  **bhavbol.com** (registered at Hostinger, DNS on Cloudflare). The rename covers everything users
  see (app name, texts, page titles, the mobile link scheme `bhavbol://`, the 2FA issuer). Internal
  names keep "bholtav" so nothing breaks: the `@bholtav/*` packages, cookie and storage keys, Redis,
  queue and index prefixes, the database name and user, the JWT audience, Docker image and project
  names, and the GitHub repository.

### 8.2 Vendors

- SMS OTP: **MSG91**, behind an SMS provider interface so the provider can be switched later
  (e.g. to Twilio) without touching business logic.
- Monitoring: **Grafana Cloud** (together with Sentry + OpenTelemetry from section 3).
- Email: **Resend** (user decision, 2026-12-26; password reset emails, 8.28), behind an email
  provider interface so the provider can be switched later (e.g. to Amazon SES) without touching
  business logic.

### 8.3 Payments, seller KYC and fees

- Secure Pay (escrow) uses **Razorpay Route**.
- Seller KYC (PAN + bank account, via a Route linked account) is required ONLY when a seller
  enables Secure Pay. Meet-in-person sellers need no KYC.
- Fees: meet in person = free. Secure Pay = buyer protection fee, default 2%.
- All fees/commission are configurable from the admin panel (stored in the DB, never hardcoded).

### 8.4 Bargaining

- A negotiation is between one buyer and the seller on one listing.
  One round = one buyer proposal + the seller's reply. The buyer's first offer is round 1.
  Maximum 3 buyer proposals per negotiation.
- Every buyer proposal is a price RANGE (min–max), including a buyer's counter to a seller's
  counter. The same range rules apply (max ≤ asking price, min ≥ minimum offer %, auto-decline
  if max < hidden minimum).
- After a decline, expiry or withdraw, the same buyer can start a new negotiation after a
  6-hour cooldown. Maximum 2 negotiations per buyer per listing per 7 days (rolling window).
- While a listing is Reserved:
  - "Buy now" is disabled for everyone except the reserved buyer.
  - Other buyers can still send offers; these are marked as "backup offers".
  - The seller cannot accept a backup offer while the listing is reserved.
  - A backup offer's expiry timer keeps running during the reservation.
  - If the reservation expires or is cancelled, the listing returns to Active and
    backup buyers are notified.
  - If the reserved sale completes, all backup offers are declined automatically
    (and their buyers are notified).
- These values are config values, never hardcoded:
  - minimum offer: 40% of asking price
  - maximum buyer proposals per negotiation: 3
  - offer expiry: 24 hours
  - reservation duration: 24 hours
  - cooldown before a new negotiation: 6 hours
  - maximum negotiations per buyer per listing: 2 per 7 days
  - escrow auto-release: 48 hours
  - Secure Pay buyer protection fee: 2%

### 8.5 Languages and search

- Full UI in English + Hindi with an in-app language switch. The i18n setup must make adding
  more Indian languages easy (add translations, no code changes to screens).
- Search works across Hindi, English and Hinglish: e.g. "मोबाइल" and "mobile" find the same items.
- Listings can be written in any language.

### 8.6 Local setup

- Git: initialise the repository (git init). Branches (user decision, 2026-12-24): `dev`
  (development) → `staging` (staging servers) → `master` (production). All three hold the same
  code and a release only moves forward by merging (dev → staging → master). Tests, test helpers,
  docs and local tools stay in the repository so CI can check every branch, and `.dockerignore`
  keeps them out of the deploy images.
  GitHub remote: https://github.com/vikrant48/Bholtav.git
- Docker Desktop is installed on the dev machine and is used for local services
  (PostgreSQL + PostGIS, Redis, OpenSearch, MinIO).
- Node: current Active LTS, pinned in .nvmrc and in package.json "engines".
  As of Step 1 that is Node 26.15.1; package.json "devEngines.runtime" makes pnpm download and
  use it for every script automatically.
- pnpm: 12.30.1, pinned in package.json "packageManager".

### 8.7 Agent instruction files

- docs/PROJECT_BRIEF.md is the source of truth. AGENTS.md is an exact copy and must be updated
  whenever the brief changes. CLAUDE.md contains only "@AGENTS.md".

### 8.8 Database foundation (Step 3, 2026-12-20)

- Database code lives in **packages/db** (Drizzle schema, migrations, seed, connection pools,
  outbox helpers), shared by apps/api and apps/worker. Frontends never use it.
- Migrations: drizzle-kit generates the "up" SQL from the schema; every migration also has a
  reviewed, hand-written `<name>.down.sql`. Our own migrator (migrate / rollback / status) runs each
  migration in one transaction under an advisory lock and refuses changed applied migrations
  (checksums). Tests apply up → down → up on a fresh database and compare the catalog.
- Partitions: the migration creates a DEFAULT partition plus the current month and the next
  3 months (UTC). A daily worker job (and one run at start-up) keeps 3 months ready.
- Outbox: a BullMQ job in apps/worker polls unpublished events with FOR UPDATE SKIP LOCKED, adds
  one BullMQ job per subscribed queue (job ID = event ID, so duplicates are dropped), then marks
  the event published. Event types with no subscribed queue are marked failed. Delivery is at
  least once: consumers must be idempotent.
- BullMQ is pinned to 6.7.16 (newer releases were less than a day old when Step 3 was built).

### 8.9 Auth API (Step 4, 2026-12-20)

- Access token: HS256 JWT, 15 min, signed with `JWT_ACCESS_SECRET` (a previous secret can be kept
  for rotation). It carries the user ID, role, session (refresh-token family) and device.
- Refresh token: random 32 bytes, only its SHA-256 is stored. Rotated on every use; reuse of a used
  token revokes the whole session family. One session per device: signing in again on the same
  device revokes the previous one. Valid 30 days. Ended sessions are also blocked in Redis until
  their access tokens expire (the guard fails closed if Redis is down).
- Web clients (`device.platform = web`) get the refresh token only in an httpOnly, Secure,
  SameSite=Strict cookie (`bholtav_refresh`, path `/v1/auth`), never in the response body.
- Phone OTP: 6 digits, valid 5 min, resend after 60 s, max 5 wrong attempts, single use; stored
  hashed (HMAC with `OTP_PEPPER`) in Redis. SMS goes through the SMS provider interface:
  MSG91 in production, a console provider locally (refused in production).
- Passwords: Argon2id (19 MiB, t=2, p=1), 12–128 characters.
- Google/Apple: ID tokens verified on the server against the providers' public keys and our client
  IDs (`GOOGLE_CLIENT_IDS`, `APPLE_CLIENT_IDS`); Apple also checks the nonce. A verified provider
  email can take over an account whose email was never verified (its password is removed and its
  sessions revoked).
- Delete account needs a sign-in in the last 10 minutes. It anonymises the user, deletes the
  profile, revokes all sessions and devices, and writes an audit log entry.
- Rate limits: Redis fixed windows per IP and per phone/email (429 with `Retry-After`).
- Every route needs a valid access token unless marked public. Roles are an explicit list
  (`@Roles('moderator', 'admin')`), with no hierarchy.
- API errors carry stable codes (`auth.*`, `validation.*`, `rate_limit.exceeded`) that clients
  translate; never English sentences.

### 8.10 Auth screens (Step 5, 2026-12-20)

- Profile API: `GET`/`PUT /v1/me/profile` (display name, default location, locality, preferred
  language). A user's `profileComplete` is false until it is saved; both apps then show profile
  setup before anything else.
- Token handling lives in one place: `AuthSessionManager` in packages/api-client (refresh 60 s
  before expiry, refresh + retry once on 401, one refresh at a time). Access tokens are kept in
  memory only. Mobile keeps the refresh token and installation ID in expo-secure-store; the web
  uses the cookie, and browser tabs take turns refreshing (Web Locks).
- The website proxies `/v1/*` to the API (Next.js rewrite, `API_URL`) so the refresh cookie is
  first-party.
- UI texts live in **packages/i18n** (plain TypeScript, shared by both apps). Language order: the
  user's saved choice → profile language → device/browser language → English. Adding a language =
  add its code to `SUPPORTED_LANGUAGES` and a translation file.
- Google/Apple buttons are hidden until their client IDs are configured. Apple sign-in on mobile is
  iOS only. The mobile app shows onboarding once; the website has none.
- Profile photo: picker and preview only; upload comes with Step 7.
- Fixed in Step 21 (8.27): the API and realtime service trust `X-Forwarded-For` only from
  private-network proxies (`TRUSTED_PROXIES`), and the reverse proxy sends `/v1` straight to the
  API and replaces any client-sent `X-Forwarded-For` with the visitor IP that Cloudflare reports
  (`CF-Connecting-IP`).
- Fixed in 8.28 (2026-12-26): "Forgot password?" (an emailed link) and "Change password" (found
  missing while testing staging on 2026-12-25).

### 8.11 Categories (Step 6, 2026-12-20)

- Two levels only: categories and sub-categories (a trigger refuses a third level). Names and
  labels are `{ en, hi }`.
- Each category has an attribute schema (the category-specific listing fields: type, options,
  required, min/max, filterable), validated with Zod in packages/validation. A sub-category
  inherits its parent's fields and can replace them by key.
- The starting tree lives in code (`packages/db/src/category-data.ts`). Since Step 20 the database
  is the source of truth: `pnpm db:seed-categories` only inserts missing categories, fields and
  options, and admins edit the tree in the admin panel (8.25). Shipped slugs, field keys, field
  types and option values never change (options can only be deprecated).
- Public API: `GET /v1/categories` and `GET /v1/categories/{idOrSlug}`, cached in Redis for 10 min.

### 8.12 Media uploads (Step 7, 2026-12-20)

- One generic `media` table for listing photos, listing videos and avatars (user decision), plus
  `listing_media` for a listing's ordered photos and video.
- Images: presigned S3 POST (JPEG/PNG/WebP, max 15 MiB). The worker checks the real file type,
  re-encodes without metadata (EXIF/GPS removed), stores public WebP sizes (thumb, medium, large)
  and deletes the private original.
- Video: Mux direct upload (MP4/MOV/WebM, max 150 MiB), 5–10 s checked from the Mux webhook
  (signature verified, each delivery handled once via `webhook_events`).
- Uploads not completed in time fail (images 1 h, video 3 h). Other users' media answers 404.
- Profile photo upload now uses this (`profiles.avatar_media_id`).

### 8.13 Listings API (Step 8, 2026-12-20)

- Statuses: draft, pending_review, active, reserved, sold, expired, rejected, archived, removed.
  Allowed transitions are enforced by a database trigger.
- Every change saves a draft; publish → automatic review in the worker. For now the review does
  basic checks only (seller active, category open, details valid, 3–10 photos and video ready)
  (user decision). Full moderation and anti-fraud come in Step 19.
- Active listings expire after 30 days (user decision; `listing_active_days` in
  `marketplace_settings` since Step 20); renew when expired or with ≤ 3 days left
  (`listing_renew_window_days`).
- Delete: a draft is erased with its media; a published listing is archived (user decision).
- Buyers get `PublicListing` only: approximate location (0.01° grid, ~1 km, a generated column),
  never the exact point, the hidden minimum price or a phone number. Non-public listings answer 404.
- The public listing page is cached in Redis for 1 min. Views are counted once per viewer per 6 h,
  buffered in Redis and written by the worker every minute.
- Every listing change writes a `listing.*` outbox event.

### 8.14 Sell screens (Step 9, 2026-12-20)

- One wizard on web (`/sell`) and mobile: category → details (generated from the category schema)
  → photos → video → price → location → preview → publish. Every change is auto-saved. The
  seller's "My listings" has a tab per status.
- Video trim: the seller picks a 5–10 s window of a video up to 180 s; the whole file is uploaded
  and Mux makes a clip of the window (user decision). The source asset is deleted once the clip is
  ready.
- Maps: react-native-maps on mobile (Apple Maps on iOS, Google on Android) and MapLibre on the web
  (user decision). The web map style is `NEXT_PUBLIC_MAP_STYLE_URL` (default: OpenFreeMap).
- Open items: check OpenFreeMap terms/capacity before production, or host our own style. Android
  release builds need `GOOGLE_MAPS_ANDROID_API_KEY` (Step 24). Uploaded media never attached to a
  listing, and videos stuck in processing, are not cleaned up yet.

### 8.15 Search indexing (Step 10, 2026-12-20)

- Only **active** listings of active sellers are in the search index (user decision). Reserved
  listings are not searchable; buyers reach them through favourites, chats or a direct link.
- Search code lives in **packages/search** (mapping, analyzers, synonyms, listing → document),
  shared by apps/worker (writes) and apps/api (reads, Step 11).
- The index is behind an alias (`<prefix>-listings` → `<prefix>-listings-v<n>-<time>`). The
  mapping is strict, so private fields can never be added by mistake.
- Text uses the ICU tokenizer, Hindi normalisation, English and Hindi stemming, a Devanagari →
  Latin field for Hinglish, and a synonym list (e.g. "मोबाइल" = "mobile" = "phone"). This needs
  the `analysis-icu` plugin (installed in the local Docker image; built into AWS OpenSearch).
- The worker's `search-indexing` queue receives listing outbox events. Each job reads the current
  database row and writes or deletes the document. Writes use external versions (the row's
  `updated_at`), so a late job never overwrites newer data.
- `pnpm search:reindex` rebuilds the whole index without downtime: new index → alias switch →
  replay changes made meanwhile → delete the old index. One run at a time.
- Open items: AWS request signing and at least 1 replica in production (Step 21).

### 8.16 Search API (Step 11, 2026-12-21)

- `GET /v1/search/listings`: text, category (with sub-categories), category-field filters
  (`attr.<key>`), price, distance, condition, posted within, verified sellers only. Sorts:
  relevance, newest, nearest, price low/high. Facet counts (each without its own filter), cursor
  paging (`search_after`), distance in results. Public, no sign-in.
- `GET /v1/feed/home`: "near you" (25 km), "recommended", "new" (100 km). A signed-in user never
  sees their own listings.
- "Verified seller" = verified phone number for now (user decision); Steps 17/18 may tighten it.
- "Recommended" = quality + nearby score: freshness, distance, video, photos, verified seller
  (Trust Score from Step 18) (user decision).
- Speed: positions rounded to ~1 km; popular searches and feeds cached in Redis (60 s). If
  OpenSearch fails, the API answers 503 `search.unavailable`; OpenSearch being down does not make
  the API or worker unhealthy.

### 8.17 Buy screens + SEO (Step 12, 2026-12-21)

- Web and mobile: home feed, category browse, search with a filter sheet generated from the
  category, sort, grid/list and a map with clustered pins, infinite scroll, skeleton loaders,
  product page (gallery, video, specs, approximate-area map, distance, seller card).
- Product buttons (Make offer, Buy now, Chat, Save, Share, Report) are shown with their final
  rules (hidden on the own listing, Buy now off while reserved, off when sold). Only Share works
  in Step 12; each later step wires its button (user decision).
- City pages use a fixed list of ~60 cities in code (`CITIES` in packages/validation) (user
  decision).
- Public URLs: `/item/<title>-<id>`, `/c/<category>`, `/city/<city>[/<category>]`; `/search` is not
  indexed.
- Web SEO: server-rendered product/category/city pages, meta tags, canonical URLs, Open Graph,
  JSON-LD Product + BreadcrumbList, robots.txt, and split sitemaps: listings in 256 shards by the
  last byte of their ID (`GET /v1/seo/sitemap/listings[/{shard}]`, read from the search index).
- The mobile app still requires sign-in for everything (unchanged). Share links use
  `EXPO_PUBLIC_SITE_URL`.
- Open items: universal links / Android App Links (Step 24); mobile tab icons.

### 8.18 Favorites + alerts (Step 13, 2026-12-21)

- Alerts are in-app for now: rows in a `notifications` table (partitioned by month), shown in an
  Alerts list with unread counts. Push and notification settings come in Step 16 on top of the
  same rows (user decision).
- Saved searches (max 20 per user) are matched against new listings as soon as they are published
  (OpenSearch percolator). At most one alert per saved search per hour, batched (user decision;
  `saved_search_alert_window_minutes` in `marketplace_settings` since Step 20).
- Price-drop alerts on saved items (max 500 favourites per user): at most one per item per 24 h
  (`price_drop_alert_min_interval_hours` in `marketplace_settings` since Step 20).
- Recently viewed is stored on the account: the last 50 listings, kept 90 days, can be cleared,
  deleted with the account (user decision).
- Open items: include the new data in the DPDP data export when it is built.

### 8.19 Chat (Step 14, 2026-12-23)

- Tables: `conversations` (one per listing + buyer; only the buyer starts one) and `messages`
  (partitioned by month). Message types: text, image, offer card (created from Step 15), system
  (e.g. "This item has been sold", posted by the worker).
- Messages are saved by the API first (`POST /v1/conversations/{id}/messages`, `Idempotency-Key`
  header required, using the `idempotency_keys` table), then broadcast through Redis
  (`@socket.io/redis-emitter`) to the realtime service. The API, worker and realtime service must
  share `REDIS_KEY_PREFIX`. Missed messages are fetched again after a reconnect (`?after=`).
- Realtime service: Socket.IO + Redis adapter; the access token is checked on connect (same rules
  and session blocklist as the API); each socket joins only its own user room. Typing events go
  through the realtime service to the other member only; read receipts are saved by the API.
- Contact details: before a deal is accepted (`conversations.deal_accepted_at`, set from Step 15)
  the API refuses messages containing phone numbers, UPI IDs or email addresses
  (`chat.contact_details_blocked`); the apps run the same check first (user decision).
- Chat photos are private: same upload pipeline (EXIF/GPS removed), stored under
  `private/chat-images/`, shown only to the two members through signed links valid 1 hour (user
  decision).
- Settings: `NEXT_PUBLIC_REALTIME_URL` (web), `EXPO_PUBLIC_REALTIME_URL` (mobile).
- Open items: move the copied token check into a shared package
  (Step 23); a signed-out socket keeps receiving messages until its token expires (max 15 min);
  unsent chat photos are not cleaned up (same gap as 8.14); include chats in the DPDP data export.

### 8.20 Offers / bargaining (Step 15, 2026-12-23)

- The bargaining values from 8.4 (and the escrow auto-release time and buyer protection fee from
  8.3) live in a one-row `marketplace_settings` table; the API and worker read it (cached ≤ 60 s).
  Admins edit it in the admin panel (Step 20).
- Tables: `negotiations` (one open per buyer + listing, a partial unique index), `offers` (each
  buyer range or seller counter) and `reservations` (one active per listing). Database triggers
  allow only the valid state changes. The rules are pure functions in packages/validation
  (`bargaining.ts`), shared by the API, worker and apps.
- Every action is one transaction: lock the listing, then the negotiation, then the active
  reservation (`SELECT … FOR UPDATE`, always in this order), check everything again, then write.
  `Idempotency-Key` is required on every offer POST.
- A seller counter must be above the buyer's maximum and at most the asking price. A seller accept
  picks a price inside the buyer's range.
- Auto-decline (buyer maximum below the hidden minimum) shows the buyer a plain "declined", the same
  as a manual decline; only the seller sees "declined automatically". A buyer counter back below
  the hidden minimum is auto-declined the same way.
- A listing can be marked "not open to offers"; then offers are refused (`offer.not_open_to_offers`).
  The reserved buyer cannot start another negotiation on that listing.
- Accepting reserves the listing (active → reserved) and sets the chat's `deal_accepted_at`, so
  contact details can then be shared. Either the buyer or the seller can cancel a reservation.
  When it ends without a sale, the listing becomes active again and backup buyers get a chat
  notice. Marking a reserved listing sold completes the reservation and declines the other open
  negotiations. Reserve/unreserve writes `listing.updated` so search drops or re-adds the listing.
- The worker expires offers and reservations every minute.
- Offer cards in chat are built per viewer with their allowed actions and update live through the
  realtime `offer:updated` event.
- Open items: the generated api-client
  types drop `null` from nullable enums (`Negotiation.closedReason`, `ListingOfferState.reason`),
  so apps use the shared Zod types for these; the chat's reservation banner appears only when the
  deal's offer card is among the loaded messages.

### 8.21 Notifications (Step 16, 2026-12-23)

- Push goes through the Expo push service (which delivers via FCM and APNs), sent only by the
  worker (`push-notifications` queue); receipts are checked 15 min later and tokens Expo reports
  as not registered are removed. The website has no push; it has the notification center and the
  settings.
- Device tokens: `PUT`/`DELETE /v1/me/devices/current/push-token` sets the Expo token on the
  caller's current device (removed from any other device; cleared when a device signs out).
- Notification center = the Step 13 alerts (`notifications` table), now also with offer updates
  and order updates (`order.updated` is prepared; Step 17 sends it). Chat messages are push only,
  never in the center; the Chats tab keeps its unread badge (user decision). The unread badge
  updates live through the realtime `notification:created` event.
- Settings (`GET`/`PUT /v1/me/notification-settings`, table `notification_settings`, defaults when
  no row): a push switch per category (messages, offers, saved searches, price drops, orders) and
  quiet hours, off by default, 22:00–08:00 in the user's timezone when turned on (default
  Asia/Kolkata). Pushes during quiet hours are dropped, not delayed; the center rows still appear
  (user decision).
- Anti-spam: chat pushes are batched per chat (`CHAT_PUSH_DELAY_SECONDS`, one push with the unread
  count) and skipped while the recipient is online (Redis presence kept by the realtime service)
  or has read the chat (user decision); at most `PUSH_MAX_PER_USER_PER_HOUR` (20) pushes per user
  per hour, except offer accepted and order updates; saved-search and price-drop limits from 8.18
  stay. A redelivered outbox event never notifies twice.
- Push and center texts are rendered in the user's language (packages/i18n); they never contain
  the hidden minimum price, exact location or phone numbers.
- Notification partitions older than `NOTIFICATION_RETENTION_DAYS` (90) are dropped by the daily
  partition job (audit_logs and messages are kept).
- Mobile: `expo-notifications` + `expo-device`; permission is asked once with a short explanation
  and from settings; Android channels messages / offers / alerts / orders; tapping a push opens
  its chat, item or alerts screen.
- Open items: EAS project ID (`EXPO_PUBLIC_EAS_PROJECT_ID`) plus FCM/APNs credentials in EAS
  (Step 24, push is skipped without them); Android monochrome notification icon (Step 24);
  notification settings in the DPDP data export.

### 8.22 Orders + payments (Step 17, 2026-12-24)

- An order starts from "Buy now" at the asking price (this also reserves the listing for the
  buyer) or from the reserved buyer's accepted offer: `POST /v1/orders` (`Idempotency-Key`). One
  open order per listing. Methods: meet in person (free) or Secure Pay (buyer pays the price + the
  buyer protection fee). The order state machine is a pure function in packages/validation
  (`orders.ts`) and a database trigger; actions lock listing → negotiation → reservation → order.
- Secure Pay needs the seller's Razorpay Route linked account. Seller KYC is an in-app form (legal
  name, email, PAN, address, bank account + IFSC); the server creates the linked account,
  stakeholder and Route settlement through Razorpay. Only IDs, status and masked PAN / account
  (last 4) are stored, never the full numbers (user decision). The seller then switches Secure Pay
  on. Razorpay code lives in **packages/payments** (REST client, signatures, payload sanitiser).
- Payment: the server creates the Razorpay order with a Route transfer to the seller, held
  (`on_hold`). Both apps pay on the website page `/pay/<orderId>?token=…` (a short-lived token,
  only its hash in Redis; the mobile app opens it in an in-app browser and returns via
  `bhavbol://orders/<id>`). The checkout signature is verified on the server, and the payment is
  fetched and checked (amount, currency) before the order is marked paid. Webhooks
  (`POST /v1/webhooks/razorpay`) are signature-checked and deduplicated by event ID in
  `webhook_events`. A payment for a cancelled order, or with a wrong amount, is refunded at once.
- Listing becomes Sold when a Secure Pay payment is captured, or when a meetup order completes
  (user decision). A refund does not relist; the seller can relist a sold listing whose order was
  refunded (`POST /v1/listings/{id}/relist`).
- Escrow: after payment the seller marks "handed over"; the buyer confirms received (money released
  to the seller) or opens a dispute within `escrow_auto_release_hours` (48), after which the money
  is released automatically. If the seller does not hand over within `handover_days` (7), the buyer
  is refunded in full, fee included (user decision).
- Meet in person: when one side marks completed, the other has `meetup_confirm_hours` (72) to
  confirm or report a problem, else the order completes; if nobody marks anything within
  `meetup_days` (7), the order is cancelled and the listing becomes active (user decision). These
  values are in `marketplace_settings`.
- Disputes and reported problems open a `support_tickets` row; admins/moderators resolve a dispute
  with a full refund or a release (`/v1/admin/support-tickets`, UI in Step 20).
- `payment_events` is an append-only log of every payment step (sanitised: no card, UPI, email,
  phone, bank or PAN data).
- Razorpay test mode: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (API and
  worker); live keys (`rzp_live_`) are refused outside production. Without keys Secure Pay is
  unavailable and meet in person still works.
- The worker runs the order timers every minute (unpaid orders, meetup auto-complete and timeout,
  escrow release, hand-over refund) and sends `order.updated` notifications.
- Account deletion is refused while the user has an open order.
- Open items: alerts on repeated failed releases/refunds (Step 22); Razorpay calls
  run while the order rows are locked, and a Razorpay success followed by a failed database commit
  relies on webhooks and the worker to reconcile (review at the test checkpoint); not yet tried
  against real Razorpay test-mode traffic; the Android return link may open a second order screen
  (Step 24); include orders and payout accounts in the DPDP data export.

### 8.23 Reviews + Trust Score (Step 18, 2026-12-24)

- After a **completed** order, the buyer and the seller can each rate the other once (1–5 stars +
  an optional comment, at most 1000 characters) within `review_window_days` (14, in
  `marketplace_settings`): `POST /v1/orders/{id}/review` (`Idempotency-Key`). Reviews are
  double-blind: hidden until both have rated or the window ends, then both become visible (user
  decision). Reviews cannot be edited; comments are public, so contact details are refused.
- Trust Score 0–100, computed by the worker (`trust-score` queue, shortly after a review, a
  completed order or a payout-account change, and nightly for recently active users) with a pure
  formula in packages/validation (`trust-score.ts`, `TRUST_FORMULA_VERSION` 1): verifications up to
  20 (phone 10, email 4, ID = Secure Pay KYC 6), ratings up to 35 (average pulled towards 3.5 until
  there are enough reviews), completed deals up to 15, chat response time up to 10 (median first
  reply, last 90 days), account age up to 10 (full after a year), minus 10 per upheld report in
  180 days (at most −30; reports arrive in Step 19, until then 0) (user decision). Stored in
  `user_trust`.
- Users with no completed deal show "New" instead of the number; the score is still used for
  ranking (user decision).
- Badges: phone verified, ID verified, top rated (4.5+ from 5+ reviews), quick responder (median
  first reply ≤ 1 h, 5+ chats), experienced seller (10+ completed sales), new (user decision).
- Shown on the product page's seller card and on the public profile (`GET /v1/users/{id}/profile`
  and `/reviews`, web `/u/<id>` noindex, mobile `user/<id>`); `GET /v1/me/trust` gives the owner
  the score parts and tips. The search index carries `sellerTrustScore` (updated when a score
  changes) and "Recommended" uses it.
- Notifications: "rate your deal" when an order completes, and "you got a review" when it becomes
  visible.
- Open items: profiles are
  cached (Redis 5 min, HTTP 60 s), so score changes show up to ~5 min late; no "see this seller's
  items" link yet (search has no seller filter); "verified seller" in search is still phone
  verified (8.16); include reviews and trust data in the DPDP data export.

### 8.24 Moderation + anti-fraud (Step 19, 2026-12-24)

- Every published or edited listing is checked by the worker (`listing-moderation` queue): banned
  words (English, Hindi, Hinglish; normalised so spacing and stretched letters do not hide a word;
  list in `banned_terms`, seeded with `pnpm db:seed-moderation`), NSFW photos (AWS Rekognition),
  duplicate photos across accounts (perceptual hash, distance ≤ 4), price far below market (under
  35% of the median of at least 10 similar active listings) and listing bursts from new accounts.
  Editing an active listing's text or photos checks it again; findings a moderator already approved
  are not raised again.
- Clear violations (a "reject" banned word, nudity with high confidence) are rejected
  automatically; uncertain ones (a "review" word, lower-confidence nudity, duplicate photos, very
  low price, new-account burst) go to `pending_review` with a moderator case (user decision). The
  seller sees only a category-level reason (`moderation.*`), never the matched word, and can edit
  and publish again.
- NSFW: `IMAGE_MODERATION_PROVIDER` = `rekognition` (required in production) or `none` (local,
  skipped and logged); region `AWS_REKOGNITION_REGION` (ap-south-1) (user decision).
- New accounts (first 7 days, user decision): at most 5 new listings per day and 10 active, review
  from the 3rd listing in 24 h, at most 10 new chats and 10 new offers per day (rolling 24 h,
  409 with `retryAt`). All thresholds live in the one-row `moderation_settings` table.
- Reports (`POST /v1/reports`, listing or user, a reason + optional text, one open report per
  reporter and target): when 3 different accounts report an active listing it goes back to
  `pending_review` until a moderator decides; reserved listings or listings with an open order are
  only queued (user decision). Upheld reports lower the Trust Score (8.23).
- Blocks (`POST`/`DELETE`/`GET /v1/blocks`, `GET /v1/blocks/{userId}`): no chats, messages or
  offers in either direction, and the blocker no longer sees the blocked user's listings in search
  and feeds. The blocked user only sees `user.blocked`, never who blocked whom.
- Moderator API (`/v1/admin/moderation/*`, roles moderator/admin): case queue, approve, reject,
  remove, dismiss/uphold reports, suspend/unsuspend users (their listings leave search), hide
  abusive reviews. A removed listing ends its reservation as `moderation` and sends
  `listing.removed`; sellers get `listing.rejected` / `listing.removed` alerts. The UI comes in
  Step 20.
- Open items: Rekognition not yet tried against real AWS; include reports and blocks in the DPDP
  data export.

### 8.25 Admin panel (Step 20, 2026-12-24)

- **apps/admin** (Next.js, separate deploy, English only, noindex, strict CSP with a per-request
  nonce, no framing). `/v1/*` is proxied to the API so its refresh cookie is first-party.
- Sign-in: email + password, then 2FA with an authenticator app (TOTP, 30 s, 6 digits, ±1 step, a
  used step is refused), set up on the first sign-in with a QR code plus 10 one-time recovery
  codes (stored hashed, shown once). Required for every moderator and admin. The TOTP secret is
  encrypted (AES-256-GCM, `ADMIN_MFA_ENCRYPTION_KEY`, required in production) (user decision).
- Admin sessions are separate: device platform `admin`, refresh cookie `bholtav_admin_refresh`
  (path `/v1/admin/auth`), at most 8 h and signed out after 30 min idle, one panel session per
  staff member. Every `/v1/admin/*` route needs such a session plus the role; an app session of an
  admin gets 403 `admin.session_required`, and a panel token is refused on app routes.
- Staff (user decision): the first admin is created with `pnpm admin:create`; admins promote or
  demote users and reset 2FA (not themselves, never the last admin). Moderators: dashboard,
  moderation queue, reports, users (suspend/unsuspend, hide reviews), disputes. Admins: all of
  that plus ban/unban, payouts (read-only), category + field editor, settings, banned terms, staff
  and the audit log.
- Suspend = temporary, until a date (max 365 days) or until lifted; the worker lifts it when the
  date passes. Ban = permanent, admin only: sessions revoked, live listings removed, refused while
  the user has an open order. Sign-in and refresh answer `auth.account_suspended` (with `until`)
  or `auth.account_banned`. Staff must be demoted before a sanction (user decision). Nobody can
  chat, offer or order with a suspended, banned or deleted account (generic `user.blocked`), so a
  seller cannot reserve an item for one; that buyer's open offers simply expire.
- Category + field editor (user decision): add categories, sub-categories and fields, edit
  labels, order, required/min/max/filterable, add or deprecate options, close/reopen; locked
  parts are refused (`admin.category_locked_change`); the category cache is cleared on save.
- Settings: every `marketplace_settings` value (fees, bargaining, order and review timings, and
  the listing and alert timings that were env values) and every `moderation_settings` threshold,
  with ranges; caches refresh within 60 s. Public `GET /v1/settings/client` gives the apps the
  values they show (e.g. escrow hours, renew window). Banned terms are edited in the panel and the
  seed is insert-only.
- Disputes: support tickets resolve with refund / release (Secure Pay disputes) or complete /
  cancel (meetup problems). Sellers get an alert + push when their payout account is activated or
  needs clarification, and can resubmit the KYC form then.
- Dashboard: users, listings, orders (GMV, Secure Pay share), negotiations and moderation backlog
  for 7/30/90 days (cached 5 min); the sidebar shows live open counts (cases, reports, disputes,
  refreshed every minute) instead of moderator push alerts (my decision).
- Audit: every staff action (sign-in success and failure, 2FA setup, recovery-code use, staff
  changes, settings with before/after values, category and banned-term edits, sanctions, case and
  ticket resolutions, review hides) writes one `audit_logs` row, in the same transaction as the
  change; automatic suspension lifts are logged as `system`.
- Open items: a KYC resubmit only re-sends the bank settlement, not the linked account or
  stakeholder details (Step 21); a ban removes listings with the reason `moderation.other`;
  payout notice pushes count towards the hourly push limit; there is no admin list of hidden or
  not-yet-visible reviews; promoting a new staff member needs their user ID; include staff data
  in the DPDP data export.

### 8.26 Settings page and local testing fixes (2026-12-24)

- Settings page on mobile (`settings` screen) and web (`/settings`) (user decision): account (edit
  profile, Secure Pay), preferences (language, theme), notifications, privacy and safety (blocked
  users), the app version (mobile), sign-out, sign-out everywhere and account deletion. The Profile
  tab keeps who is signed in, the Trust Score, a Settings link and the user's activity (my
  listings, orders, favourites, saved searches, alerts, recently viewed) as compact rows.
- Theme: device setting (default), light or dark. Mobile keeps the choice in secure storage
  (`bholtav.theme`) and applies it with React Native `Appearance`; the web keeps it in a cookie
  (`bholtav_theme`) that the server reads to set `<html data-theme>`, so the first paint already
  has the right colours. A device setting only; not saved in the profile.
- Fixes found while testing locally: mobile uploads read the real file size with
  `expo-file-system` (`fetch(uri).blob().size` is wrong on Android, so storage refused the file);
  remote push is skipped in Expo Go on Android (not supported there since SDK 53); the web serves
  the MapLibre worker from `public/` (copied at dev/build start) because Turbopack breaks its
  default worker URL; `pnpm admin:create` shows its prompts again; the sell photo and video
  buttons are just "Gallery" / "Camera".
- Testing on a phone over Wi-Fi: set `S3_PUBLIC_ENDPOINT` and `MEDIA_PUBLIC_BASE_URL` (API and
  worker) and the `EXPO_PUBLIC_*` URLs to the PC's LAN address, then run `pnpm search:reindex`
  (search documents keep full photo URLs).

### 8.27 Cloud infrastructure: free single server (Step 21, 2026-12-24)

- Production starts free (user decision): one **Oracle Cloud Always Free** ARM server
  (VM.Standard.A1.Flex, 2 OCPU, 12 GB, Ubuntu; Oracle lowered the free limit from 4 OCPU / 24 GB
  in 2026, and a bigger server is switched off when the trial ends) runs everything with
  **Docker Compose** (`infra/prod/`): api, realtime, worker, web, admin, PostgreSQL 16 + PostGIS,
  Redis, OpenSearch, MinIO, **Caddy** and **cloudflared**. The AWS setup in section 3 stays the
  target for later scale.
- Staging (user decision, 2026-12-25; replaces "no staging server for now"): the `staging` branch
  runs **on the developer's PC** (Docker Desktop) from the same compose file, in a separate clone,
  as its own Docker project (`bholtav-staging`, made by `./make-env.sh --staging`) with its own
  data, secrets, test keys and Cloudflare tunnel. Host names are one level below the domain
  (`staging.bhavbol.com`, `staging-admin.bhavbol.com`, `staging-media.bhavbol.com`), because
  Cloudflare's free certificate does not cover deeper names. Cloudflare Access lets only the owner
  open it, except `/v1` and `/socket.io` (webhooks and the mobile app). It is deployed by hand
  (`./deploy.sh latest`, `DEPLOY_BRANCH=staging`) and is reachable only while the PC is on. A
  second free Oracle server is not possible (production uses the whole allowance), and sharing
  the production server would put production at risk. `dev` runs only locally.
- Domain and Cloudflare (user decision): `bhavbol.com` uses Cloudflare (Free plan) for DNS, HTTPS
  and caching. A **Cloudflare Tunnel** (the `cloudflared` service, `CLOUDFLARE_TUNNEL_TOKEN`)
  connects out from the server, so the server has no open web ports (only SSH). The tunnel's public
  host names all point to `http://caddy:80`, and Caddy (plain HTTP, private network only) routes:
  - `bhavbol.com`: the website, `/v1` (API, webhooks) and `/socket.io` (realtime), so cookies stay
    first-party; `www.bhavbol.com` redirects to it;
  - `admin.bhavbol.com`: the admin panel and its `/v1`;
  - `media.bhavbol.com`: MinIO, but only reading one file (GET/HEAD) and the signed upload form
    (POST); bucket listings and MinIO's own API answer 404. The Host header is kept, so presigned
    upload and download signatures match.
  Caddy takes the visitor IP only from Cloudflare's `CF-Connecting-IP` header, and only from
  private-network peers; any `X-Forwarded-For` the visitor sends is replaced. The domain is one
  setting (`DOMAIN`), so it can change without code changes.
- Storage: MinIO on the server (bucket `bhavbol-media`) instead of S3 + CloudFront. Cloudflare R2
  was ruled out for uploads because it has no presigned POST, which the upload size limits rely on
  (8.12). Processed images (`images/…`) can be read by anyone who knows the exact name (a MinIO
  policy with read only, no listing: `infra/prod/minio/public-images.json`) and are cached by
  Cloudflare; everything else is private (the worker marks private files `Cache-Control:
  private`).
- The website and the admin panel run on the same server, not on Vercel (user decision).
- One app image (`infra/docker/app.Dockerfile`, node 26 bookworm-slim) holds every server app; each
  service runs its own command. `NEXT_PUBLIC_*` values and the website and admin URLs are build
  arguments. PostGIS on ARM comes from our own image (`infra/docker/postgres`, postgres:16 + the
  PGDG `postgresql-16-postgis-3` package), because the postgis/postgis image is amd64 only. Images
  are pinned by digest.
- Settings live only in `infra/prod/.env` on the server (`make-env.sh` asks for the domain and the
  tunnel token and creates it with random secrets; never committed); each service gets only the
  values it needs. An empty value means "not set" in the api, realtime and worker settings.
- Deploys: a push to `master` runs CI; when CI passes, GitHub Actions (`deploy.yml`, environment
  `production`) logs in over SSH with a deploy-only key and a pinned host key and runs
  `deploy.sh <commit>` (only commits on master). It checks the Caddyfile, builds the image tagged
  with the commit, runs migrations and the insert-only seeds, starts everything and waits until all
  health checks pass, then reloads Caddy's config and tags the image `latest` (for manual
  commands). If the Caddyfile check or the build fails, nothing is started and the previous commit
  is checked out again. If the new version does not become healthy, the previous version (its
  commit, image and compose file) is started again without the one-off jobs; `.env` is not rolled
  back. Migrations are never rolled back, so each must work with the previous app version; the
  same holds for a new PostgreSQL, Redis, OpenSearch or MinIO image (a rollback or a redeploy
  leaves a running, healthy data service as it is). Commits older than the live one are refused
  (undo a release by reverting it on master). `deploy.sh` without a commit (after editing `.env`)
  restarts the live version without the migrate job, since after a rollback the database is ahead
  of it and its migrator refuses that; it has nothing older to fall back to. A deploy keeps running
  if the SSH connection drops (output also in `infra/prod/deploy.log`), and only one runs at a time.
- CI starts the same local services as `docker-compose.yml` (PostgreSQL + PostGIS, Redis,
  OpenSearch with the ICU plugin, MinIO) for the integration tests; until Step 21 it had only
  PostgreSQL and Redis, and it had been failing (format check) since 2026-12-20. `pnpm services:up`
  waits only for the long-running services and then runs the MinIO jobs, because
  `docker compose up --wait` reports a finished one-off job as a failure.
- Backups (user decision): `backup.sh` (daily cron) writes a `pg_dump` and keeps 7 on the server.
  When R2 is set (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`), it also
  copies the dump to a private **Cloudflare R2** bucket (`db/`, deleted there after 30 days) and
  copies new photos from MinIO (`media/`, with their Cache-Control; copy only: files deleted in
  MinIO stay in R2). rclone runs in a container (the `backup` service, profile `tools`). Listing
  videos are stored only at Mux and are not in the backup. A copy of `infra/prod/.env` must be kept
  off the server: a restored database needs the same secrets (the admins' 2FA key above all). A
  restore goes into an empty database and then runs the migrate job, so a backup taken before the
  newest migrations still works. Moving to a new server: a last backup on the old one, which is
  then stopped completely, and the data is restored before the new one starts (`docs/DEPLOYMENT.md`).
- `TRUSTED_PROXIES` (api, realtime; default loopback, link-local and private networks) replaces
  trusting any proxy (fixes the 8.10 open item).
- Phone sign-in is off until MSG91 + DLT registration (user decision): `SMS_PROVIDER=none` makes
  the API answer 503 `auth.sms_unavailable`, and `NEXT_PUBLIC_PHONE_SIGN_IN` /
  `EXPO_PUBLIC_PHONE_SIGN_IN=false` hide "Continue with phone" (email becomes the main choice, the
  sign-in text no longer mentions a mobile number, and old phone sign-in links go to the sign-in
  options).
- The NSFW photo check is off for now (user decision): `IMAGE_MODERATION_PROVIDER=none` is allowed
  in production and the worker logs a warning at start. Photos then pass without the check (a
  photo is held for review only while a provider is configured and its check was skipped). The
  other moderation checks (banned words, duplicate photos, price, new-account bursts, reports)
  still run.
- Open items: one server means no redundancy (an outage or a full disk stops everything); R2 needs
  a payment method on the Cloudflare account even within the free 10 GB; the R2 media copy never
  removes deleted files (DPDP: deleted users' photos stay there until cleaned up); listing videos
  have no backup outside Mux; per-IP rate limits count each IPv6 address on its own, so a visitor
  with a /64 can rotate addresses (group IPv6 by prefix, Step 23); local development MinIO still
  allows anonymous listing of `images/` (production does not); Cloudflare's
  free plan limits request bodies to 100 MB and its terms may require a paid service if image
  traffic becomes very large; uploads through the tunnel are not yet tried with real 15 MB
  photos; Rekognition on this server needs AWS keys passed to the worker (not wired); no monitoring
  yet (Step 22); the Oracle free tier can reclaim idle free-only accounts (upgrade to Pay As You Go
  keeps it free); the domain renews at Hostinger's regular price on 2027-12-24 (consider moving it
  to Cloudflare Registrar before then); the AWS items in section 3 and the AWS-specific open items
  from 8.15 (request signing, replicas) apply only when moving to AWS.

### 8.28 Password reset and change (2026-12-26)

- Accounts with an email address can reset a forgotten password, and accounts with a password can
  change it while signed in (user decision). Emails go through Resend (8.2): `EMAIL_PROVIDER` =
  `resend` (`RESEND_API_KEY`, `EMAIL_FROM_ADDRESS`), `console` (local only: prints them with the
  link; refused in production) or `none` ("Forgot password?" answers 503 `auth.email_unavailable`;
  production and staging start with `none` until Resend is set up). Links point to `SITE_URL`.
- `POST /v1/auth/password/forgot` answers 202 the same way whether or not an account uses the
  address, and the email is sent after the answer, so neither the answer nor its timing shows who
  has an account. Only active accounts get a link. Limits: 20 per IP and 5 per address per hour.
- The link is `<SITE_URL>/reset-password#token=…`: 32 random bytes in the URL fragment, which
  browsers never send to a server (so it is not in server or Cloudflare logs, nor in Referer
  headers). Redis keeps only its SHA-256, for 30 minutes (`PASSWORD_RESET_LINK_MINUTES`). It works
  once, only while it is the user's newest link, and only while the password is still the one it
  was sent for. The website page reads it, removes it from the address bar and sends no Referer.
  The mobile app has no reset screen: the link opens the website (my decision).
- `POST /v1/auth/password/reset` sets the new password (the sign-up policy), marks the email
  address verified (opening the link proves the mailbox), and signs the account out on every
  device; the user then signs in again.
- `POST /v1/auth/password/change` (signed in) needs the current password: a wrong one answers
  400 `auth.wrong_password`, not 401, so the apps do not take it for an expired session (10 tries
  per 15 minutes). It signs out every other device, keeps the current one, and voids open reset
  links. An account without a password (phone, Google or Apple only) answers 409
  `auth.password_not_set`; the apps show "Change password" only when the account has one. Such an
  account can still set a password with "Forgot password?" if it has an email address.
- After a reset or a change, a "your password was changed" email goes to the account's address.
  Emails are in the user's language (packages/i18n, English and Hindi) and never contain the
  password. Each step writes an audit log row (`auth.password_reset_requested`,
  `auth.password_reset`, `auth.password_changed`).
- Staff accounts are the same accounts: the admin panel has no reset of its own (staff use the
  website), 2FA is still asked at the next panel sign-in, and a reset or change also ends panel
  sessions (my decision).
- Open items: email addresses are still not verified at sign-up (a reset verifies them); Resend
  sends from outside India (allowed by the DPDP Act; mention it in the privacy policy); the free
  Resend plan allows 100 emails a day; the admin sign-in page has no "Forgot password?" link.
