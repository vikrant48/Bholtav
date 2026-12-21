# PROJECT BRIEF – "Bholtav" – Second-hand Marketplace (India-first)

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
- Infra: AWS Mumbai (ap-south-1), Docker, ECS Fargate, Terraform, GitHub Actions, Cloudflare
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

- App name: **Bholtav**.

### 8.2 Vendors

- SMS OTP: **MSG91**, behind an SMS provider interface so the provider can be switched later
  (e.g. to Twilio) without touching business logic.
- Monitoring: **Grafana Cloud** (together with Sentry + OpenTelemetry from section 3).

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

- Git: initialise the repository (git init). Default branch: main.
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
- Open item (fix by Step 21): the API trusts `X-Forwarded-For` from any proxy, and the Next.js
  rewrite passes it through, so per-IP rate limits can be bypassed. Trust only known proxies, or
  route `/v1` to the API at the load balancer.

### 8.11 Categories (Step 6, 2026-12-20)

- Two levels only: categories and sub-categories (a trigger refuses a third level). Names and
  labels are `{ en, hi }`.
- Each category has an attribute schema (the category-specific listing fields: type, options,
  required, min/max, filterable), validated with Zod in packages/validation. A sub-category
  inherits its parent's fields and can replace them by key.
- The tree lives in code (`packages/db/src/category-data.ts`) and is upserted by slug with
  `pnpm db:seed-categories` in every environment. Shipped slugs and option values never change.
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
- Active listings expire after 30 days (`LISTING_ACTIVE_DAYS`, user decision); renew when expired
  or with ≤ 3 days left.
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
- Open items: Trust Score in the index (Step 18); re-sync a seller's listings when their account is
  suspended (Step 19); AWS request signing and at least 1 replica in production (Step 21).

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
  `SAVED_SEARCH_ALERT_WINDOW_MINUTES`).
- Price-drop alerts on saved items (max 500 favourites per user): at most one per item per 24 h
  (`PRICE_DROP_ALERT_MIN_INTERVAL_HOURS`).
- Recently viewed is stored on the account: the last 50 listings, kept 90 days, can be cleared,
  deleted with the account (user decision).
- Open items: push (Step 16); dropping notification partitions older than 90 days (Step 16);
  alert timings editable in the admin panel (Step 20); include the new data in the DPDP data
  export when it is built.
