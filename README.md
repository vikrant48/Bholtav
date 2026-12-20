# Bholtav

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
docker compose up -d --wait   # starts PostgreSQL, Redis, OpenSearch, MinIO and waits until healthy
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

| Command                                 | What it does                                                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------------- |
| `pnpm dev`                              | Run every app in watch mode                                                                 |
| `pnpm dev --filter "@bholtav/api..."`   | Run one app plus watchers for the packages it uses (without `...`: packages are built once) |
| `pnpm lint`                             | ESLint everywhere                                                                           |
| `pnpm typecheck`                        | TypeScript (strict) everywhere                                                              |
| `pnpm test`                             | Unit + integration tests (integration tests need Docker running)                            |
| `pnpm build`                            | Production build of every app and package                                                   |
| `pnpm format` / `pnpm format:check`     | Prettier write / check                                                                      |
| `pnpm check`                            | Format check, lint, typecheck, test (CI also runs `build` and `check:generated`)            |
| `pnpm api:generate`                     | Regenerate the OpenAPI document and the typed API client                                    |
| `pnpm check:generated`                  | Fail if the OpenAPI document, API client or database migrations are out of date             |
| `pnpm db:migrate`                       | Apply pending database migrations                                                           |
| `pnpm db:rollback [--steps N \| --all]` | Undo the last migration (or N, or all of them)                                              |
| `pnpm db:status`                        | List applied and pending migrations                                                         |
| `pnpm db:seed`                          | Insert the categories and the development accounts (refuses to run in production)           |
| `pnpm db:seed-categories`               | Insert or update the category tree only (reference data; runs in every environment)         |
| `pnpm db:generate`                      | Generate a migration from Drizzle schema changes (then write its `.down.sql`)               |
| `pnpm search:reindex`                   | Rebuild the listings search index from PostgreSQL (no downtime)                             |
| `docker compose up -d --wait`           | Start local services in the background                                                      |
| `docker compose ps`                     | Show service status                                                                         |
| `docker compose logs -f <service>`      | Follow a service's logs                                                                     |
| `docker compose down`                   | Stop local services (data is kept)                                                          |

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
`refresh`, `logout`, `logout-all`, `DELETE account`, `me`.

- **Local sign-in codes are not sent by SMS**: with `SMS_PROVIDER=console` (the local default)
  the API prints `OTP for +91******0001: 123456` in its log. Production uses MSG91.
- Access tokens last 15 minutes. Refresh tokens rotate on every use; reusing an old one signs that
  session out. Web clients (`device.platform = "web"`) get the refresh token as an httpOnly cookie.
- Google/Apple sign-in need `GOOGLE_CLIENT_IDS` / `APPLE_CLIENT_IDS` in `apps/api/.env`
  (empty = that sign-in answers 503).
- Routes for staff use `@Roles('moderator', 'admin')`.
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
- **Review** (worker, queue `listing-moderation`): basic checks only for now — seller active,
  category still open, details valid, 3–10 photos and the video ready. Approved listings stay
  active for `LISTING_ACTIVE_DAYS` (default 30, in both `apps/api/.env` and `apps/worker/.env`);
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
  concrete index `bholtav-listings-v1-<time>`. On first start (no alias) the worker creates one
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
pulling Step 7, run `docker compose up -d` once more so that job runs.
If a port is already in use on your machine, copy `.env.example` to `.env` at the repository root,
change the port there, and update the matching URL in `apps/*/.env`.

## Mobile app

`pnpm dev` starts the Expo dev server together with everything else. To run only the mobile app and
the shared packages it uses (the trailing `...` also starts their watchers, so changes to
`packages/*` reach the app):

```sh
pnpm dev --filter "@bholtav/mobile..."
```

Set `EXPO_PUBLIC_API_URL` in `apps/mobile/.env` so the app can reach the API:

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
- **Google / Apple buttons** are hidden until configured: `NEXT_PUBLIC_GOOGLE_CLIENT_ID`,
  `NEXT_PUBLIC_APPLE_SERVICE_ID` + `NEXT_PUBLIC_APPLE_REDIRECT_URI` (web) and
  `EXPO_PUBLIC_GOOGLE_{ANDROID,IOS,WEB}_CLIENT_ID` (mobile). The API's `GOOGLE_CLIENT_IDS` /
  `APPLE_CLIENT_IDS` must list the same IDs. Native Google sign-in needs a development build
  (not Expo Go). Apple sign-in on mobile is iOS only.
- **Language**: English / हिन्दी switch on the Profile tab. Texts are in `@bholtav/i18n`.
- **Profile photo**: uploaded as soon as it is picked (see Media uploads) and saved with the
  profile. The worker must be running for it to become ready.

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
  on every push to `main` or `dev` and every pull request.

## Troubleshooting

- **`pnpm dev` says a port is in use** – another process is using 3000/3001/4000/4001/4002/8081.
  Stop it, or change `PORT` in that app's `.env` (and `--port` in its `package.json` for web/admin).
- **OpenSearch keeps restarting** – increase Docker Desktop's memory limit (Settings → Resources).
- **Tests fail with `ECONNREFUSED`** – start Docker services first:
  `docker compose up -d --wait`. Database tests create (and drop) a temporary database per test
  file on that server; point `TEST_DATABASE_URL` at another server if needed.
- **API or worker health says `database: down`** – Docker services are not running, or the
  tables were never created: run `pnpm db:migrate`.
