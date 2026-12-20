# @bholtav/db

PostgreSQL 16 + PostGIS access for the **backend services** (`apps/api`, `apps/worker`). The
frontends never use this package: they talk to the API only.

- Drizzle ORM schema (`src/schema`) and the migrations generated from it (`migrations/`).
- A migrator with hand-written rollbacks, and a CLI (`migrate`, `rollback`, `status`, `seed`).
- `createDatabase()`: separate read-write and read-only connection pools (read-replica ready).
- The transactional outbox (`enqueueOutboxEvent`) and the relay's queries.
- Monthly partition maintenance, development seed data, test helpers.

## Tables (Step 3)

| Table              | Purpose                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------- |
| `users`            | Account and sign-in identifiers (phone, email + Argon2id hash, Google, Apple), role, status |
| `profiles`         | Public name, avatar, default location (PostGIS `geography(Point,4326)`), language           |
| `devices`          | One row per app installation per user (push token, last seen, revoked)                      |
| `refresh_tokens`   | SHA-256 hashes only, per device, with rotation families for reuse detection                 |
| `audit_logs`       | Append-only (a trigger rejects UPDATE/DELETE), partitioned by month on `created_at`         |
| `idempotency_keys` | Stored responses for retried create-offer / create-order / payment requests                 |
| `outbox_events`    | Events written in the same transaction as the change; the worker publishes them to BullMQ   |

IDs are UUID v7 (time-ordered) from the `uuid_generate_v7()` database function. Phone numbers are
stored as E.164 Indian mobiles (`+91…`), money as integer paise.

## Commands

From the repository root (each builds this package first):

```sh
pnpm db:migrate                 # apply pending migrations
pnpm db:status                  # applied / pending
pnpm db:rollback                # undo the last migration
pnpm db:rollback --steps 2      # undo the last two
pnpm db:rollback --all          # undo everything
pnpm db:seed                    # development accounts (idempotent; refuses NODE_ENV=production)
pnpm db:generate                # new migration from schema changes
```

The CLI reads `DATABASE_URL` (and `NODE_ENV`) from the environment, or from `packages/db/.env`
(created by `pnpm setup:env`). In production, `rollback` also needs `--yes`.

Seed accounts (all with a profile; sign-in arrives with the Auth step):

| Phone         | Email                  | Role      |
| ------------- | ---------------------- | --------- |
| +916000000001 | admin@bholtav.test     | admin     |
| +916000000002 | moderator@bholtav.test | moderator |
| +916000000003 | priya@bholtav.test     | user      |
| +916000000004 | rahul@bholtav.test     | user (hi) |

## Changing the schema

1. Edit the Drizzle schema in `src/schema/`.
2. `pnpm db:generate` writes `migrations/<NNNN>_<name>.sql` plus a snapshot in `migrations/meta/`.
   Review the SQL. drizzle-kit cannot express everything (e.g. `PARTITION BY`, custom types are
   quoted): edit the file by hand and say so in a comment at its top.
3. **Write `migrations/<NNNN>_<name>.down.sql`** that undoes exactly that migration. The migrator
   refuses to run without it.
4. `pnpm --filter @bholtav/db test`: the migration tests apply every migration on a fresh database,
   roll back one at a time, re-apply, and compare the database catalog at each step.
5. Commit the schema change, both SQL files and the `meta/` changes together.

For SQL drizzle-kit does not generate (functions, triggers, data fixes), create an empty migration
with `pnpm --filter @bholtav/db exec drizzle-kit generate --custom --name <name>` (after
`pnpm --filter @bholtav/db build`) and write both files yourself.

Rules:

- **Never edit a migration that has been applied anywhere.** The migrator stores each file's
  checksum and stops if an applied file changed. Write a new migration instead.
- Each migration runs in its own transaction, under a PostgreSQL advisory lock, so concurrent
  deploys apply it once. A migration whose first line is `-- migrate:no-transaction` runs without a
  transaction (needed for `CREATE INDEX CONCURRENTLY`); keep such a migration to one statement.
- Extensions: migration 0000 creates `postgis` and `citext` only if they are missing, and its down
  migration drops only the ones it created.
- CI fails if the schema and the migrations disagree (`pnpm check:generated`).

## Using the database in a service

```ts
import { createDatabase, databaseOptionsFromEnv, eq, users } from '@bholtav/db';

const database = createDatabase(databaseOptionsFromEnv(env, 'bholtav-api'));
await database.primary.select().from(users).where(eq(users.id, id)); // reads your own writes
await database.replica.select().from(users); // heavy reads; replica lag applies
await database.close(); // on shutdown
```

- `primary` is the read-write pool. `replica` uses `DATABASE_READ_URL` when set (its connections
  are read-only), otherwise it is the primary.
- Pool settings come from `DATABASE_POOL_MAX`, `DATABASE_READ_POOL_MAX` and
  `DATABASE_STATEMENT_TIMEOUT_MS` (see `src/env.ts`). Keep processes × pool size below the
  server's connection limit.
- Drizzle's query operators (`eq`, `and`, `sql`, …) are re-exported from this package, so the apps
  use one drizzle-orm copy and do not depend on it themselves. Use raw SQL (`sql`) for PostGIS
  queries.

### Publishing events (transactional outbox)

Write the event with the same transaction as the change it describes:

```ts
await database.primary.transaction(async (tx) => {
  await tx.update(listings).set({ status: 'active' }).where(eq(listings.id, id));
  await enqueueOutboxEvent(tx, {
    aggregateType: 'listing',
    aggregateId: id,
    eventType: 'listing.published',
    payload: { listingId: id },
  });
});
```

The worker's outbox relay (`apps/worker/src/outbox`) publishes pending events to the BullMQ queues
listed for their type in `apps/worker/src/outbox/outbox.routes.ts`: one job per queue, with the
event ID as job ID. Delivery is at least once, so consumers must be idempotent (key work on the
event ID). An event type with no route is marked failed; so is an event Redis refused
`OUTBOX_MAX_ATTEMPTS` times. Failed events stay in the table with `last_error`.

### Partitions

`audit_logs` is partitioned by month (UTC). Migration 0002 creates a `DEFAULT` partition and the
partitions for the current month and the next three. The worker's daily maintenance job (and one
run at start-up) keeps three months ready (`ensureMonthlyPartitions`). It logs a warning if rows
land in the `DEFAULT` partition: those must be moved before their month's partition can be created.

## Tests

```ts
import { createTestDatabase } from '@bholtav/db/testing';

const database = await createTestDatabase({ migrate: true }); // fresh, uniquely named database
// … use database.url …
await database.drop();
```

The test server is `TEST_DATABASE_URL`, or the docker-compose PostgreSQL. Its role needs
`CREATEDB` (the local and CI ones have it).

## Not done yet

- **TODO (Step 21 – infrastructure):** separate database roles for migrations (DDL) and for the
  services (DML only), and running migrations as a deploy step.
- **TODO (steps that start using them):** clean-up jobs for expired `idempotency_keys`, expired or
  revoked `refresh_tokens`, and old published `outbox_events`.
- **TODO (Step 4 – Auth):** outside production, the SMS provider must log OTPs instead of sending
  them (the seed phone numbers may belong to real people).
