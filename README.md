# Bhavbol

India-first marketplace for buying and selling used products: Android + iOS apps, a server-rendered
website, and an admin panel, backed by NestJS services.

The product and engineering brief is [docs/PROJECT_BRIEF.md](docs/PROJECT_BRIEF.md) – read it first.

## Repository layout

| Path                    | What it is                                                     | Local URL                             |
| ----------------------- | -------------------------------------------------------------- | ------------------------------------- |
| `apps/api`              | REST API – NestJS + Fastify, versioned under `/v1`, Swagger    | http://localhost:4000/v1/health       |
| `apps/realtime`         | Socket.IO service (chat, offers, live updates) + Redis adapter | http://localhost:4001/health          |
| `apps/worker`           | Background jobs (BullMQ): outbox relay, media, search indexing | http://localhost:4002/health          |
| `apps/web`              | Public website – Next.js App Router (SSR for SEO)              | http://localhost:3000                 |
| `apps/admin`            | Admin panel – Next.js, deployed separately                     | http://localhost:3001                 |
| `apps/mobile`           | Android + iOS app – Expo, Expo Router, NativeWind              | Expo dev server on :8081              |
| `packages/config`       | Shared TypeScript + ESLint configuration                       |                                       |
| `packages/shared-types` | Enums and types shared by every app (roles, statuses, …)       |                                       |
| `packages/validation`   | Zod schemas used by clients and the API (phone, price, …)      |                                       |
| `packages/api-client`   | Typed API client generated from the API's OpenAPI document     |                                       |
| `packages/db`           | Drizzle schema, migrations, seed, DB client (api + worker)     |                                       |
| `packages/search`       | OpenSearch listings index: mappings, analyzers, documents      |                                       |
| `packages/ui-tokens`    | Design tokens: colours, spacing, fonts, light/dark themes      |                                       |
| `docker-compose.yml`    | PostgreSQL 16 + PostGIS, Redis, OpenSearch, MinIO              | see [Local services](#local-services) |
| `infra/`                | Production: app image, server setup, deploy + backup scripts   | see [Deployment](#deployment)         |

## Prerequisites

| Tool           | Version                  | Notes                                                                                                                                                                                                                                         |
| -------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Docker Desktop | recent, WSL 2 on Windows | Give it at least 4 GB of memory (OpenSearch needs ~1 GB).                                                                                                                                                                                     |
| pnpm           | 12.30.1                  | `npm install -g pnpm@12.30.1`                                                                                                                                                                                                                 |
| Node.js        | 26.15.1 (Active LTS)     | Pinned in `.nvmrc`. pnpm **downloads and uses this version automatically** for every script (`devEngines.runtime`), so any Node ≥ 18 is enough to run pnpm itself. Editors/IDEs work best with Node 26 installed too (`fnm use` / `nvm use`). |
| Git            | any recent               |                                                                                                                                                                                                                                               |

To run the mobile app you also need **Expo Go** on a phone, or an Android emulator / iOS simulator.

## First-time setup

Run these from the repository root (PowerShell, bash and zsh all work):

```sh
pnpm install          # installs everything and sets up the Git hooks
pnpm setup:env        # creates apps/*/.env and packages/*/.env from their .env.example (never overwrites)
pnpm services:up     # starts PostgreSQL, Redis, OpenSearch, MinIO and waits until healthy
pnpm db:migrate       # creates the database tables
pnpm db:seed          # categories + development accounts (see packages/db/README.md)
pnpm dev              # starts all apps in watch mode
```

Then open:

- Website – http://localhost:3000
- Admin panel – http://localhost:3001
- API health – http://localhost:4000/v1/health
- API docs (Swagger) – http://localhost:4000/docs
- Realtime health – http://localhost:4001/health
- Worker health – http://localhost:4002/health
- Mobile – scan the QR code printed by Expo with Expo Go (see [Mobile app](#mobile-app))

Stop the apps with `Ctrl+C`. Stop the services with `docker compose down`
(add `-v` to also delete their data).

## Everyday commands

| Command                                 | What it does                                                                                                                                   |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                              | Run every app in watch mode                                                                                                                    |
| `pnpm dev --filter "@bholtav/api..."`   | Run one app plus watchers for the packages it uses (without `...`: packages are built once)                                                    |
| `pnpm lint`                             | ESLint everywhere                                                                                                                              |
| `pnpm typecheck`                        | TypeScript (strict) everywhere                                                                                                                 |
| `pnpm test`                             | Unit + integration tests (integration tests need Docker running)                                                                               |
| `pnpm build`                            | Production build of every app and package                                                                                                      |
| `pnpm format` / `pnpm format:check`     | Prettier write / check                                                                                                                         |
| `pnpm check`                            | Format check, lint, typecheck, test (CI also runs `build` and `check:generated`)                                                               |
| `pnpm api:generate`                     | Regenerate the OpenAPI document and the typed API client                                                                                       |
| `pnpm check:generated`                  | Fail if the OpenAPI document, API client or database migrations are out of date                                                                |
| `pnpm db:migrate`                       | Apply pending database migrations                                                                                                              |
| `pnpm db:rollback [--steps N \| --all]` | Undo the last migration (or N, or all of them)                                                                                                 |
| `pnpm db:status`                        | List applied and pending migrations                                                                                                            |
| `pnpm db:seed`                          | Insert the categories and the development accounts (refuses to run in production)                                                              |
| `pnpm db:seed-categories`               | Insert missing categories, fields and options only (never overwrites admin edits; every env)                                                   |
| `pnpm admin:create`                     | Create an admin account (email + password) or promote an existing one; prompts, or reads `ADMIN_EMAIL`, `ADMIN_DISPLAY_NAME`, `ADMIN_PASSWORD` |
| `pnpm db:generate`                      | Generate a migration from Drizzle schema changes (then write its `.down.sql`)                                                                  |
| `pnpm search:reindex`                   | Rebuild the listings search index from PostgreSQL (no downtime)                                                                                |
| `pnpm services:up`                      | Start local services in the background                                                                                                         |
| `docker compose ps`                     | Show service status                                                                                                                            |
| `docker compose logs -f <service>`      | Follow a service's logs                                                                                                                        |
| `docker compose down`                   | Stop local services (data is kept)                                                                                                             |

## Shared packages

Apps import shared code as `@bholtav/<name>`. Each package is compiled to `dist/`; `pnpm dev`,
`pnpm build`, `pnpm test` etc. build packages before the apps that use them.

- [`@bholtav/shared-types`](packages/shared-types) – enums (user roles, listing status, item
  condition, offer status, deal method, order status) and shared types. Enum values are lowercase
  `snake_case` strings and are stored as-is in the database and the API.
- [`@bholtav/validation`](packages/validation/README.md) – Zod schemas for phone numbers, email,
  prices, coordinates, cursor pagination, sign-in and profile requests. Money is always an integer number of **paise**.
- [`@bholtav/ui-tokens`](packages/ui-tokens/README.md) – colours, spacing, fonts and light/dark
  themes, as CSS variables (web, admin) and a Tailwind theme (mobile).
- [`@bholtav/api-client`](packages/api-client/README.md) – typed client + TanStack Query helpers,
  and `AuthSessionManager` (keeps the user signed in: token refresh and retry).
- [`@bholtav/i18n`](packages/i18n/README.md) – English and Hindi UI text shared by the apps, a
  small translator and API-error → message helpers. Adding a language needs only a new
  translation file.
- [`@bholtav/db`](packages/db/README.md) – PostgreSQL access for the backend services only (the
  frontends never touch the database): Drizzle schema, migrations with hand-written rollbacks,
  read/write connection pools, the transactional outbox, seed data.
- [`@bholtav/search`](packages/search/README.md) – the OpenSearch listings index (mappings,
  Hindi/English/Hinglish analyzers, synonyms) and the listing → document mapping (backend only).

### Changing the API

After adding or changing an API endpoint, run:

```sh
pnpm api:generate
```

This writes `apps/api/openapi/openapi.json` from the NestJS code and regenerates
`packages/api-client/src/generated`. Commit both. CI fails if they are out of date
(`pnpm check:generated` runs the same check locally).

## Authentication (API)

All routes need `Authorization: Bearer <accessToken>` unless they are marked public (health,
sign-in, refresh). Endpoints are under `/v1/auth` (see Swagger at http://localhost:4000/docs):
phone OTP (`otp/request`, `otp/verify`), `email/register`, `email/login`, `google`, `apple`,
`refresh`, `logout`, `logout-all`, `DELETE account`, `me`, and passwords (`password/forgot`,
`password/reset`, `password/change`).

- **Local sign-in codes are not sent by SMS**: with `SMS_PROVIDER=console` (the local default)
  the API prints `OTP for +91******0001: 123456` in its log. Production uses MSG91.
- **Local emails are not sent**: with `EMAIL_PROVIDER=console` (the local default) the API prints
  each email in its log, including the "Forgot password?" link
  (`http://localhost:3000/reset-password#token=…`). Production uses Resend (brief 8.28).
- Access tokens last 15 minutes. Refresh tokens rotate on every use; reusing an old one signs that
  session out. Web clients (`device.platform = "web"`) get the refresh token as an httpOnly cookie.
- Google/Apple sign-in need `GOOGLE_CLIENT_IDS` / `APPLE_CLIENT_IDS` in `apps/api/.env`
  (empty = that sign-in answers 503).
- Routes for staff use `@Roles('moderator', 'admin')`. Every `/v1/admin/*` route (except
  `/v1/admin/auth/*`) also needs an admin panel session (password + 2FA): an app session of a staff
  member answers 403 `admin.session_required`, and an admin panel token is refused on app routes.
- Suspended or banned accounts: sign-in and refresh answer 403 `auth.account_suspended` (with
  `until` when the suspension has an end date) or `auth.account_banned`.
- Categories (public): `GET /v1/categories` (the tree) and `GET /v1/categories/{idOrSlug}` (one
  category with its listing fields), cached in Redis.
- Profile: `GET`/`PUT /v1/me/profile` (name, photo, default location, language). A new user's
  `profileComplete` is `false` until the profile is saved; the apps then show profile setup.

## Media uploads (photos and videos)

Every upload is a row in `media` (purpose `listing_photo`, `listing_video` or `avatar`). Clients
never send files through the API:

1. `POST /v1/media/uploads` `{ purpose, contentType, byteSize }` checks type and size (images:
   JPEG/PNG/WebP up to 15 MiB; video: MP4/MOV/WebM up to 150 MiB) and returns where to upload.
2. **Images**: a presigned S3 `POST` form (MinIO locally) that only accepts that key, type and at
   most the declared size; send its `fields`, then the file as the last field `file`. Then call
   `POST /v1/media/{id}/complete`. The worker checks the real file type from its bytes, re-encodes
   it without any metadata (EXIF/GPS removed), stores WebP `thumb`/`medium`/`large` under
   `images/<id>/` (public, cached forever) and deletes the private original. Poll
   `GET /v1/media/{id}` until `status` is `ready` (`uploadImage` in `@bholtav/api-client` does all of
   this).
3. **Video**: a Mux direct-upload URL (`PUT` the file). Mux calls `POST /v1/webhooks/mux` (signature
   checked, each delivery handled once); a video must be 5–10 seconds long, otherwise it fails with
   `media.video_duration_out_of_range` and is deleted at Mux. Ready videos have a public
   `playbackId` (`streamUrl` is HLS).
4. **Trimmed video (Mux clip)**: to use a 5–10 second part of a longer video, send
   `clip: { startSeconds, endSeconds }` with the upload request (listing videos only; the window is
   5–10 s long and ends by `MAX_SOURCE_VIDEO_SECONDS` = 180 s). The whole file is uploaded as above.
   When Mux reports the upload ready, the API checks that it is at most 180 s long and contains the
   window (otherwise `media.video_duration_out_of_range`) and writes `media.video_clip_requested`;
   the worker asks Mux for a clip asset of the window (`POST /video/v1/assets` with
   `mux://assets/<source>`, our media ID as passthrough). When the clip is ready (5–10 s checked
   again) the media becomes `ready` with the **clip's** playback ID, and the worker deletes the
   uploaded source at Mux (`media.video_asset_unused`). The media stays `processing` until then.
   Duplicate clips (retried jobs) are deleted; failing or deleting the media deletes both assets.
   Omit `clip` when the video already is 5–10 s and is used whole.

`DELETE /v1/media/{id}` removes an item (not while a listing uses it); the worker deletes its files.
Uploads not completed within an hour (videos: 3 hours) fail with `media.upload_expired`. Other users'
media always answers 404.

- **Local video uploads need a Mux account**: set `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET` and
  `MUX_WEBHOOK_SECRET` in `apps/api/.env` (and the token in `apps/worker/.env`), and point a Mux
  webhook at a public tunnel to `http://localhost:4000/v1/webhooks/mux` (e.g. `cloudflared tunnel
--url http://localhost:4000`). Without them, video uploads answer 503 `media.video_unavailable`.
- **Android emulator / phone**: upload URLs use `S3_PUBLIC_ENDPOINT` (e.g. `http://10.0.2.2:9000`),
  and images are served from `MEDIA_PUBLIC_BASE_URL`; both must be reachable from the device.

## Listings

The sell flow saves a draft at every step; publishing sends it to automatic review.

| Endpoint                                          | What it does                                                                       |
| ------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `POST /v1/listings`                               | Start a draft (any fields may still be missing).                                   |
| `PATCH /v1/listings/{id}`                         | Change fields (left out = unchanged; `photoIds` replaces the photo list in order). |
| `POST /v1/listings/{id}/publish`                  | Check everything (400 lists each missing field) → `pending_review`.                |
| `POST /v1/listings/{id}/mark-sold`                | `active` → `sold`.                                                                 |
| `POST /v1/listings/{id}/renew`                    | `expired` (or ≤ 3 days left) → active for another period.                          |
| `DELETE /v1/listings/{id}`                        | A draft is erased with its media; a published listing is archived.                 |
| `GET /v1/me/listings`, `GET /v1/me/listings/{id}` | The seller's own listings with every private field.                                |
| `GET /v1/listings/{id}`                           | The public page (no sign-in needed; `?lat=&lng=` adds `distanceKm`).               |

- **Lifecycle**: `draft → pending_review → active → reserved → sold`, plus `rejected`, `expired`,
  `archived` and `removed`. The database enforces the allowed transitions.
- **Review** (worker, queue `listing-moderation`): seller active, category still open, details
  valid, 3–10 photos and the video ready, plus the moderation checks (see "Moderation"). Approved listings stay
  active for `listingActiveDays` days (default 30; `marketplace_settings`, edited in the admin panel);
  the worker expires them every 10 minutes, and reviews any listing still waiting after 15 minutes
  (its job was lost). Rejected listings carry a `listing.rejected.*` reason;
  the seller fixes them and publishes again.
- **Privacy**: buyers get `PublicListing` only: an approximate location (~1 km grid), never the
  exact point, the hidden minimum price or a phone number. Drafts, listings in review, rejected,
  expired and deleted listings answer 404 to everyone; another seller's listing answers 404 to
  every seller endpoint.
- **Cache and views**: the public page is cached in Redis for a minute (dropped on every change).
  Views are counted once per viewer per 6 hours (never the seller's own), buffered in Redis and
  written to the database by the worker every minute. The worker's `REDIS_KEY_PREFIX` must match
  the API's.
- Every change writes an outbox event (`listing.*`).

## Selling (web and mobile)

The sell wizard is the same on the website (`/sell`) and in the app (Sell tab): **category →
details → photos → video → price → location → preview → publish**, with a progress bar.

- The draft is created when the category is chosen; every change is saved automatically (shown as
  "Saving…" / "All changes saved" / "Couldn't save – Retry"), so the seller can leave and continue
  later from the Sell page or **My listings**. Live, in-review and expired listings open in edit
  mode with a "Save changes" button; reserved and sold listings are read-only.
- The details form is generated from the category's fields (text, numbers, year, yes/no, choices).
- Photos (3–10): crop (free, 1:1, 4:3) and rotate before upload, reorder, set the cover; each photo
  shows its upload progress and can be retried.
- Video: record or pick one, then choose a 5–10 second window; the whole file is uploaded and Mux
  cuts the clip (see [Media uploads](#media-uploads-photos-and-videos)).
- Location: GPS or a draggable map pin. Buyers only see the approximate area (~1 km).
  - Web: MapLibre with `NEXT_PUBLIC_MAP_STYLE_URL` (`apps/web/.env`; default: the free
    OpenFreeMap style — check its terms and capacity before production, or use our own).
  - Mobile: react-native-maps (Apple Maps on iOS; Google on Android). Android release builds need
    `GOOGLE_MAPS_ANDROID_API_KEY` (an EAS secret); in Expo Go no key is needed.
- **My listings** (`/my-listings`, or from the Profile tab in the app): tabs per status, with
  Continue/Edit, Mark as sold, Renew and Delete.

## Buying and browsing (web and mobile)

- **Home:** search box, categories, and the feed rows "Near you", "Recommended for you" and "Just
  listed" (from `GET /v1/feed/home`).
- **Buyer location:** a city from the fixed list (`CITIES` in `@bholtav/validation`, about 60
  cities) or the current position, rounded to ~1 km. The website keeps it in the `bholtav_loc`
  cookie so server-rendered pages can use it. The app keeps it on the device, falling back to the
  profile's default location.
- **Search** (`/search` on the web, the Search tab in the app):
  - Everything is in the URL, so a search can be shared.
  - Filter sheet: category, price, distance, condition, posted within, verified sellers, and the
    chosen category's own fields, with counts.
  - Sort, grid/list view and a map with clustered pins (the map shows the results loaded so far,
    with "Load more").
  - Infinite scroll and skeleton loaders.
- **Product page** (`/item/<title>-<id>`):
  - Photo gallery, video, price, condition, the category's details, description.
  - Approximate area map (a ~1 km circle, never a pin) and the distance from the buyer.
  - Seller card: name, photo, member since, verified phone.
  - Buttons Make offer, Buy now, Chat, Save, Share and Report are shown with their final rules
    (hidden on your own listing; Buy now off while reserved; off when sold). For now only
    **Share** works; the others say "coming soon" (signed-out users go to sign-in first). They
    are wired in Steps 13 (Save), 14 (Chat), 15 (Make offer), 17 (Buy now) and 19 (Report).
- **Mobile:** the whole app still needs sign-in, as before. Share links use
  `EXPO_PUBLIC_SITE_URL` (required in `apps/mobile/.env`, e.g. `http://localhost:3000`; add it to
  an existing `.env` by hand).

### Website SEO

- Server-rendered pages: product (`/item/…`), category (`/c/<category>`), city
  (`/city/<city>`) and city + category (`/city/<city>/<category>`).
- Each page has a title, description, canonical URL (from `NEXT_PUBLIC_SITE_URL`), Open Graph and
  Twitter tags. Product pages also have JSON-LD `Product` (offer price in INR, condition,
  availability) and `BreadcrumbList`. Sold listings are `noindex`; `/search` is not indexed.
- `robots.txt` allows the public pages and blocks search, selling, account and API paths.
- **Split sitemaps:** `/sitemap.xml` is an index of:
  - `/sitemaps/static.xml` (home, city and top-level category pages);
  - `/sitemaps/categories.xml` (sub-category and city × category pages);
  - `/sitemaps/listings/<shard>.xml`, one per shard (0–255, by the last byte of the listing ID;
    each stays far below 50,000 URLs), with photos.
    Listing sitemaps read the search index through `GET /v1/seo/sitemap/listings[/{shard}]`.

## Chat (realtime)

- Buyers start a chat from a product page ("Chat"); the chat list and chat screen are at `/chats`
  on the web and in the Chats tab of the app. Messages: text, photos, offer cards (Step 15) and
  system notices.
- The API saves every message, then broadcasts it through Redis to the realtime service
  (`apps/realtime`, Socket.IO, port 4001 locally). Each socket signs in with the access token and
  joins only its own room. Typing indicators and read receipts are live.
- Before a deal is accepted, messages with phone numbers, UPI IDs or email addresses are refused.
- Chat photos are private (signed links valid 1 hour, only for the two members).
- Settings: the API, worker and realtime service must use the same `REDIS_KEY_PREFIX`;
  `NEXT_PUBLIC_REALTIME_URL` (web) and `EXPO_PUBLIC_REALTIME_URL` (mobile, e.g.
  `http://<your computer's Wi-Fi IP>:4001` on a phone) point the apps at the realtime service.
- After pulling Step 14: `pnpm db:migrate` (migration 0013).

## Offers (bargaining)

- Buyers tap "Make offer" on a product page and send a price range (min–max) with an optional
  note. The negotiation then lives in the chat as live offer cards: the seller accepts (at a price
  inside the range), counters or declines; the buyer accepts the counter, counters back with a new
  range or withdraws. Accepting reserves the listing for the buyer; other buyers can still send
  backup offers.
- The rules (minimum offer %, rounds, expiry, reservation time, cooldown, limits) come from the
  `marketplace_settings` table (one row, defaults from the brief §8.4); admin editing comes with
  Step 20.
- The API checks every action again after locking the listing, the negotiation and the reservation
  (`SELECT … FOR UPDATE`, always in that order); database triggers refuse invalid state changes.
  Every POST needs an `Idempotency-Key` header.
- The worker expires offers and reservations every minute and closes open negotiations when a
  listing is sold, archived or expires.
- Endpoints: `GET /v1/settings/marketplace`, `GET /v1/listings/{id}/offer-state`,
  `POST /v1/listings/{id}/negotiations`, `POST /v1/negotiations/{id}/accept|counter|decline|withdraw`,
  `GET /v1/negotiations/{id}`, `GET /v1/me/negotiations`, `POST /v1/reservations/{id}/cancel`.
- After pulling Step 15: `pnpm db:migrate` (migration 0014).

## Notifications

- The worker sends push notifications through the Expo push service for chat messages, offer
  updates, saved-search matches, price drops and (from Step 17) order updates. The same alerts
  (except chat messages) appear in the in-app Alerts list on the web and in the app.
- Users choose a push switch per category and optional quiet hours (web
  `/settings/notifications`, and the settings screen in the app).
- Chat pushes are batched per chat (`CHAT_PUSH_DELAY_SECONDS`) and skipped while the person is
  online; every user gets at most `PUSH_MAX_PER_USER_PER_HOUR` pushes per hour.
- Push on a real phone needs a development build with an EAS project ID
  (`EXPO_PUBLIC_EAS_PROJECT_ID`) and FCM/APNs credentials in EAS (Step 24). Without them the app
  skips push registration; the Alerts list still works. `EXPO_ACCESS_TOKEN` (worker, optional) is
  used when the Expo account requires access tokens for push.
- After pulling Step 16: `pnpm install` and `pnpm db:migrate` (migration 0015).

## Orders and payments

- "Buy now" or the reserved buyer's "Complete purchase" creates an order: meet in person (free,
  both mark completed) or Secure Pay (escrow through Razorpay Route; the buyer pays the price +
  the buyer protection fee). My orders: `/orders` on the web, "My orders" in the app.
- Payment happens on the website page `/pay/<orderId>`; the app opens it in an in-app browser.
  The money is held until the buyer confirms receipt, or `escrow_auto_release_hours` (default 48)
  after the seller marks it handed over; disputes open a support ticket. Both apps read such
  admin-editable values from `GET /v1/settings/client`.
- Sellers turn on Secure Pay at `/settings/secure-pay` (web) or "Secure Pay setup" (app) after
  KYC (PAN + bank account, sent to Razorpay; only the last 4 digits are stored). When Razorpay
  asks for clarification the seller gets an alert (and push) and can send the form again there.
- Razorpay test mode: put test keys (`rzp_test_…`) in `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`
  in `apps/api/.env` and `apps/worker/.env`, and the webhook secret in `RAZORPAY_WEBHOOK_SECRET`.
  For webhooks locally, expose `POST /v1/webhooks/razorpay` through a tunnel (e.g. cloudflared)
  and add that URL in the Razorpay dashboard (test mode). Without keys only meet in person works.
- After pulling Step 17: `pnpm install` and `pnpm db:migrate` (migration 0016).

## Reviews and Trust Score

- After a completed order, buyer and seller rate each other once (1–5 stars + optional comment)
  on the order screen within 14 days. Reviews are hidden until both have rated or the 14 days end.
- The worker computes each user's Trust Score (0–100) from verifications, ratings, completed
  deals, chat response time, account age and (from Step 19) upheld reports, and keeps badges
  (phone/ID verified, top rated, quick responder, experienced seller, new). Users without a
  completed deal show "New".
- Score and badges appear on the product page's seller card and on public profiles (web
  `/u/<id>`, app user screen); the search index uses the score for "Recommended".
- After pulling Step 18: `pnpm db:migrate` (migration 0017).

## Moderation and anti-fraud

- **Automatic checks** on every published or edited listing (worker queue `listing-moderation`):
  banned words, NSFW photos, duplicate photos across accounts, price far below market, and bursts
  from new accounts. Clear violations are rejected; doubtful ones wait in `pending_review` for a
  moderator.
- **Setup**: `pnpm db:migrate` (0017, 0018) and `pnpm db:seed-moderation` (banned words +
  settings row; `pnpm db:seed` also runs it).
- **NSFW photos**: `IMAGE_MODERATION_PROVIDER=rekognition` with `AWS_REKOGNITION_REGION`
  (default `ap-south-1`) and AWS credentials in `apps/worker/.env`; locally `none` skips the check.
- **New accounts** (first 7 days): limits on listings, chats and offers; values in the
  `moderation_settings` table.
- **Reports and blocks**: `POST /v1/reports`; `POST`/`DELETE`/`GET /v1/blocks`. Three reports from
  different accounts hide an active listing until a moderator decides.
- **Moderators**: `/v1/admin/moderation/*` (queue, approve, reject, remove, reports, suspend users,
  hide reviews).
- **Worker (Step 20)**: suspensions with an end date are lifted automatically every 5 minutes
  (audit entry with actor `system`, `user.unsuspended`); after a ban (`user.banned`) the worker
  removes any of the user's listings still live (pending review, active, reserved; not those with
  an open order), which closes their negotiations and cancels reservations by `moderation`.
  Banned-term edits reach the worker within 60 seconds. Sellers get an in-app + push notice when
  their payout account is activated or needs clarification.

## Admin panel (apps/admin)

- `pnpm --filter @bholtav/admin dev` → http://localhost:3001. English only (internal tool). Set
  `API_URL` in `apps/admin/.env`: `/v1/*` is proxied to the API so the admin refresh cookie
  (`bholtav_admin_refresh`, Path `/v1/admin/auth`) is first-party.
- Sign-in: email + password, then an authenticator app code (2FA is set up on the first sign-in
  with a QR code drawn in the browser; the 10 recovery codes are shown once). The access token
  stays in memory; the panel signs out after 30 minutes without activity (the API enforces 30 min
  idle / 8 h absolute too).
- Moderators see Dashboard, Moderation queue, Reports, Users (suspend, hide reviews) and Disputes;
  admins see everything (bans, payouts, categories, settings, banned terms, staff, audit log). The
  sidebar shows live open counts (cases, reports, disputes), refreshed every minute.
- **API** (`/v1/admin/*`, Swagger tag per area; every staff action writes one `audit_logs` row in
  the same transaction): `auth` (login → `mfa/setup` or `mfa/verify` → session; `refresh`,
  `logout`, `me`), `stats`, `users` (search, detail, suspend/unsuspend, ban/unban), `staff`,
  `moderation`, `reports`, `reviews`, `support-tickets`, `payouts` (read-only), `categories`,
  `settings`, `banned-terms`, `audit-logs`. Public `GET /v1/settings/client` gives the apps the
  admin-editable values.
- After pulling Step 20: `pnpm install`, `pnpm db:migrate` (migration 0019), set
  `ADMIN_MFA_ENCRYPTION_KEY` in `apps/api/.env` and `API_URL` in `apps/admin/.env`, then
  `pnpm admin:create`.
- **First admin**: `pnpm admin:create` (see Everyday commands). Admins then promote or demote staff
  and reset 2FA in the panel; the last admin cannot be demoted.
- **2FA secrets** are encrypted with `ADMIN_MFA_ENCRYPTION_KEY` (32 random bytes, base64:
  `openssl rand -base64 32`; required in production). Changing the key makes every staff member
  set up 2FA again (an admin resets it). Without the key the admin sign-in answers 503.
- `LISTING_ACTIVE_DAYS` is gone from `apps/api/.env`: listing timings are in `marketplace_settings`
  (edited in the panel).
- Security headers: a per-request nonce Content-Security-Policy (`src/proxy.ts`), no framing,
  `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`.

## Search indexing

Buyers browse and search listings in OpenSearch; PostgreSQL stays the source of truth (brief §4).

- **What is indexed:** only **active** listings of active sellers. Reserved, sold, expired,
  archived, rejected listings and drafts are not in the index (buyers reach a reserved listing
  through favourites, chats or its link). Documents hold public fields only: the approximate
  location (~1 km grid), never the exact point, the hidden minimum price or a phone number.
- **How it stays current:** listing outbox events go to the worker's `search-indexing` queue. The
  job reads the listing's current row and writes or deletes its document (versioned with the
  row's `updated_at`, so a late job never overwrites newer data). Drafts are skipped.
- **Index and alias:** the worker writes to the alias `bholtav-listings`, which points at a
  concrete index `bholtav-listings-v<n>-<time>`. On first start (no alias) the worker creates one
  and queues a full reindex.
- **Full reindex:** `pnpm search:reindex` builds a new index from every active listing, switches
  the alias in one step, replays changes made meanwhile and deletes the old index. Searches keep
  working throughout. Run it after a mapping change and whenever the index looks out of step.
- **Languages:** the ICU tokenizer plus Hindi normalisation, English and Hindi stemming, a
  transliteration field (Devanagari → Latin) and a synonym list
  ([`synonyms.ts`](packages/search/src/synonyms.ts)) make "मोबाइल", "mobile" and "phone" find the
  same items. This needs the **analysis-icu** plugin: the local image installs it, so after
  pulling Step 10 rebuild it once with `docker compose up -d --build opensearch`.
- Settings (`apps/worker/.env`): `OPENSEARCH_URL`, `OPENSEARCH_USERNAME`/`OPENSEARCH_PASSWORD`
  (secured clusters only), `OPENSEARCH_INDEX_PREFIX`, `OPENSEARCH_REPLICAS`,
  `SEARCH_REINDEX_BATCH_SIZE`.
- **Mapping changes:** Step 11 (index v2, `sellerVerified`) and Step 12 (index v3,
  `sitemapShard`). After pulling either, run `pnpm search:reindex` once.

## Search API

| Endpoint                               | What it does                                                             |
| -------------------------------------- | ------------------------------------------------------------------------ |
| `GET /v1/search/listings`              | Search with filters, sorts, facet counts and cursor paging (no sign-in). |
| `GET /v1/feed/home`                    | Home feed: near you, recommended, new (sign-in optional).                |
| `GET /v1/seo/sitemap/listings`         | Sitemap shards with listings (count, last change); for the website.      |
| `GET /v1/seo/sitemap/listings/{shard}` | One page (≤ 5,000) of a shard's public listings, in ID order.            |

- **Filters** (query string, shareable): `q`, `category` (ID or slug; includes sub-categories),
  `condition=new,good`, `priceMin`/`priceMax` (paise), `lat`+`lng` with `radiusKm`,
  `postedWithin` (`24h`, `7d`, `30d`), `verified=true`, and category fields as
  `attr.<key>=a,b` (choices, yes/no) or `attr.<key>.min`/`attr.<key>.max` (numbers, years; they
  need `category` and must be filterable fields of it). Build the query string with
  `toListingSearchParams` from `@bholtav/validation` (the generated client type cannot describe
  `attr.*`).
- **Sorts:** `relevance` (default with `q`; gently favours fresh and nearby listings), `newest`
  (default without `q`), `nearest` (needs `lat`+`lng`), `price_asc`, `price_desc`.
- **Results:** listing cards with `distanceKm` (from the exact `lat`/`lng` given), `total`
  (exact up to 1,000) and, on the first page, **facets**: sub-category, condition, posted-within
  and verified counts, the price range, and per category field the value counts or number range.
  Each facet is counted without its own filter, so the other choices stay visible.
- **Paging:** pass `nextCursor` as `cursor` with the same filters and sort.
- **Verified seller** (for now): the seller's phone number is verified. Steps 17/18 may tighten
  this (KYC, Trust Score); a reindex applies a new rule.
- **Home feed:** position from `lat`/`lng`, else the signed-in user's default location, else
  none. "Near you" = closest within 25 km; "recommended" = proximity, freshness and listing
  quality (video, photos, verified seller; Trust Score from Step 18; personal picks from
  favourites come in Step 13); "new" = newest within 100 km (all of India without a position).
  A signed-in user never sees their own listings in the feed.
- **Speed (target < 200 ms):** positions are rounded to ~1 km, so nearby requests share work;
  popular searches (asked twice within 5 minutes) and feeds are cached in Redis for
  `SEARCH_CACHE_TTL_SECONDS` (default 60); later pages and feeds skip facets; results read only
  card fields. If OpenSearch fails or is slower than `SEARCH_REQUEST_TIMEOUT_MS` the API answers
  503 `search.unavailable`. OpenSearch being down does not mark the API or worker unhealthy
  (`/health` still reports it).

## Local services

| Service                 | Address                        | Credentials (local only)                |
| ----------------------- | ------------------------------ | --------------------------------------- |
| PostgreSQL 16 + PostGIS | `localhost:5432`, db `bholtav` | `bholtav` / `bholtav_local_only`        |
| Redis                   | `localhost:6379`               | none                                    |
| OpenSearch              | http://localhost:9200          | none (security plugin disabled locally) |
| MinIO (S3 API)          | http://localhost:9000          | `bholtav` / `bholtav_local_only`        |
| MinIO console           | http://localhost:9001          | same as above                           |

The `bholtav-media` bucket is created automatically by the `minio-setup` job, and `minio-policy`
makes its `images/` folder readable without credentials (as the CDN does in production). After
pulling Step 7, run `pnpm services:up` once more so that job runs.
If a port is already in use on your machine, copy `.env.example` to `.env` at the repository root,
change the port there, and update the matching URL in `apps/*/.env`.

## Mobile app

`pnpm dev` starts the Expo dev server together with everything else. To run only the mobile app and
the shared packages it uses (the trailing `...` also starts their watchers, so changes to
`packages/*` reach the app):

```sh
pnpm dev --filter "@bholtav/mobile..."
```

Set `EXPO_PUBLIC_SITE_URL` (the website's address, used in Share links; e.g.
`http://localhost:3000`) and `EXPO_PUBLIC_API_URL` in `apps/mobile/.env`. The API URL depends on
where the app runs:

- iOS simulator: `http://localhost:4000`
- Android emulator: `http://10.0.2.2:4000`
- Physical phone (Expo Go): `http://<your computer's Wi-Fi IP>:4000` – phone and computer must be on the same network

## Signing in (mobile and web)

Both apps have: sign-in options (phone OTP, Google, Apple, email), the OTP screen with a resend
timer, profile setup and edit (name, photo upload, location, language), the five tabs (Home,
Search, Sell, Chats, Profile: placeholders for now), sign out, sign out everywhere and delete
account. The mobile app also shows a short onboarding the first time. With the local API, the
OTP is printed in the API log (see above).

- **Website**: `/v1/*` is proxied to the API (`API_URL` in `apps/web/.env`, default
  `http://localhost:4000`; set at build time), so the refresh cookie is first-party. The
  cookie is `Secure`: it works on `http://localhost` in Chrome and Firefox, not in Safari
  (use https).
- **Phone sign-in** can be switched off while no SMS provider is set up: `SMS_PROVIDER=none`
  (API) plus `NEXT_PUBLIC_PHONE_SIGN_IN=false` (web) and `EXPO_PUBLIC_PHONE_SIGN_IN=false`
  (mobile) hide "Continue with phone".
- **Google / Apple buttons** are hidden until configured: `NEXT_PUBLIC_GOOGLE_CLIENT_ID`,
  `NEXT_PUBLIC_APPLE_SERVICE_ID` + `NEXT_PUBLIC_APPLE_REDIRECT_URI` (web) and
  `EXPO_PUBLIC_GOOGLE_{ANDROID,IOS,WEB}_CLIENT_ID` (mobile). The API's `GOOGLE_CLIENT_IDS` /
  `APPLE_CLIENT_IDS` must list the same IDs. Native Google sign-in needs a development build
  (not Expo Go). Apple sign-in on mobile is iOS only.
- **Language**: English / हिन्दी switch on the Profile tab. Texts are in `@bholtav/i18n`.
- **Profile photo**: uploaded as soon as it is picked (see Media uploads) and saved with the
  profile. The worker must be running for it to become ready.
- **Suspended or banned accounts**: sign-in and session refresh are refused; both apps sign the
  user out and the sign-in screen says why (with the end date of a suspension).

## Environment variables

Each app has a committed `.env.example` describing every variable it reads; the real `.env` files are
git-ignored. Backend services validate their environment with Zod at startup and refuse to start with
a clear message if something is missing. Never put secrets in `EXPO_PUBLIC_*` or `NEXT_PUBLIC_*`
variables – those are bundled into the apps.

## Code quality

- TypeScript `strict` everywhere, no `any` (enforced by ESLint).
- ESLint (type-aware) + Prettier. A Git pre-commit hook (Husky + lint-staged) formats and lints the
  files you commit.
- CI (GitHub Actions, `.github/workflows/ci.yml`) runs format check, lint, typecheck, tests and build
  on every push to `dev`, `staging` or `master` and every pull request. It starts the same local
  services as `docker-compose.yml` (PostgreSQL, Redis, OpenSearch, MinIO) for the integration tests.

## Branches and releases

- `dev` – day-to-day work. `staging` – what runs on the staging servers. `master` – production.
- All three hold the same code. A release moves forward only: merge `dev` into `staging`, test it
  there, then merge `staging` into `master`. Never commit to `staging` or `master` directly.
- Tests, test helpers, docs and local tools stay in the repository (CI runs the tests before every
  deploy) but never reach a server: deploy images are built with `.dockerignore`, which leaves them
  out.

## Deployment

Production runs on one free server (Oracle Cloud) with Docker Compose, behind Cloudflare
(`https://bhavbol.com`): a Cloudflare Tunnel brings visitors in, so the server opens no web ports,
and nightly backups can go to Cloudflare R2. A push to `master` deploys automatically once CI
passes. Step-by-step guide: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Troubleshooting

- **`pnpm dev` says a port is in use** – another process is using 3000/3001/4000/4001/4002/8081.
  Stop it, or change `PORT` in that app's `.env` (and `--port` in its `package.json` for web/admin).
- **OpenSearch keeps restarting** – increase Docker Desktop's memory limit (Settings → Resources).
- **Tests fail with `ECONNREFUSED`** – start Docker services first:
  `pnpm services:up`. Database tests create (and drop) a temporary database per test
  file on that server; point `TEST_DATABASE_URL` at another server if needed.
- **API or worker health says `database: down`** – Docker services are not running, or the
  tables were never created: run `pnpm db:migrate`.
