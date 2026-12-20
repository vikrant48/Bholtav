# Bholtav

India-first marketplace for buying and selling used products: Android + iOS apps, a server-rendered
website, and an admin panel, backed by NestJS services.

The product and engineering brief is [docs/PROJECT_BRIEF.md](docs/PROJECT_BRIEF.md) – read it first.

## Repository layout

| Path                    | What it is                                                     | Local URL                             |
| ----------------------- | -------------------------------------------------------------- | ------------------------------------- |
| `apps/api`              | REST API – NestJS + Fastify, versioned under `/v1`, Swagger    | http://localhost:4000/v1/health       |
| `apps/realtime`         | Socket.IO service (chat, offers, live updates) + Redis adapter | http://localhost:4001/health          |
| `apps/worker`           | Background jobs (BullMQ): outbox relay, partition maintenance  | http://localhost:4002/health          |
| `apps/web`              | Public website – Next.js App Router (SSR for SEO)              | http://localhost:3000                 |
| `apps/admin`            | Admin panel – Next.js, deployed separately                     | http://localhost:3001                 |
| `apps/mobile`           | Android + iOS app – Expo, Expo Router, NativeWind              | Expo dev server on :8081              |
| `packages/config`       | Shared TypeScript + ESLint configuration                       |                                       |
| `packages/shared-types` | Enums and types shared by every app (roles, statuses, …)       |                                       |
| `packages/validation`   | Zod schemas used by clients and the API (phone, price, …)      |                                       |
| `packages/api-client`   | Typed API client generated from the API's OpenAPI document     |                                       |
| `packages/db`           | Drizzle schema, migrations, seed, DB client (api + worker)     |                                       |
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
pnpm db:seed          # optional: development accounts (see packages/db/README.md)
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
| `pnpm db:seed`                          | Insert the development accounts (refuses to run in production)                              |
| `pnpm db:generate`                      | Generate a migration from Drizzle schema changes (then write its `.down.sql`)               |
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
- Profile: `GET`/`PUT /v1/me/profile` (name, default location, language). A new user's
  `profileComplete` is `false` until the profile is saved; the apps then show profile setup.

## Local services

| Service                 | Address                        | Credentials (local only)                |
| ----------------------- | ------------------------------ | --------------------------------------- |
| PostgreSQL 16 + PostGIS | `localhost:5432`, db `bholtav` | `bholtav` / `bholtav_local_only`        |
| Redis                   | `localhost:6379`               | none                                    |
| OpenSearch              | http://localhost:9200          | none (security plugin disabled locally) |
| MinIO (S3 API)          | http://localhost:9000          | `bholtav` / `bholtav_local_only`        |
| MinIO console           | http://localhost:9001          | same as above                           |

The `bholtav-media` bucket is created automatically by the `minio-setup` job.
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
timer, profile setup and edit (name, photo preview, location, language), the five tabs (Home,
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
- The profile photo is only previewed; uploading arrives with media upload (Step 7).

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
