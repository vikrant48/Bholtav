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

## Categories (Step 6)

`categories` holds the two-level category tree (top-level categories and their sub-categories;
a trigger refuses a third level). Each row has an `attribute_schema`: the extra listing fields of
that category (type, options, required, min/max, filterable), validated with
`attributeSchemaSchema` from `@bholtav/validation`. A sub-category inherits its parent's fields.
Names and labels are `{ "en": …, "hi": … }`; a check requires a name's `en` text (migration 0012
fixed the check of 0003, which let a name without `en` through).

From Step 20 the database is the source of truth: admins edit categories in the admin panel
(labels, order, open/closed, fields, options). [`src/category-data.ts`](src/category-data.ts) is the
starting tree: `pnpm db:seed-categories` validates every schema first, then INSERTS what is missing
(categories by slug, fields by key, options by value) and never changes anything that exists, so
admin edits survive. Locked once created: the slug and the parent (trigger
`categories_lock_identity`, migration 0019), and field keys, field types and option values
(`checkCategoryChange` in the API). A retired option is marked `deprecated: true` (hidden for new
values, kept on existing listings), never deleted. The API caches categories in Redis for 10
minutes; admin edits clear the cache.

## Media (Step 7)

- `media`: one row per uploaded file (listing photo, listing video, avatar, chat photo) with its owner,
  `purpose`, `status` (`pending_upload` → `processing` → `ready`, or `failed` / `deleted`), the
  private upload key (images only), the processed WebP sizes (`variants`: `{ thumb, medium, large:
{ key, width, height } }`) or the Mux IDs, playback ID and duration (videos). Checks keep each
  status consistent (e.g. `ready` needs the processed result, `failed` needs a `media.*` reason).
- `listing_media`: a listing's photos and video in order (`position` 0–99, unique per listing and
  checked at commit, so positions can be swapped in one transaction). A media item belongs to at
  most one listing and cannot be removed while linked. `listing_id` references `listings` (links
  go with the listing), and a trigger only accepts listing photos/videos of the listing's seller.
- `webhook_events`: provider deliveries already handled (`mux`, `razorpay`), written in the same
  transaction as their effect so retries are no-ops.
- `profiles.avatar_media_id` replaces `avatar_key` (set to null if the media row is removed).
- Trimmed listing videos (Step 9, migration 0010): `clip_start_seconds` / `clip_end_seconds` hold
  the 5–10 s window the seller picked (both or neither, listing videos only, start ≥ 0, length
  checked with 1 ms slack), `mux_asset_id` is then the uploaded source and `mux_clip_asset_id`
  (unique) the Mux clip asset that is served. A ready trimmed video must have its clip asset.

`media-storage.ts` holds the shared bucket layout (`uploads/<id>` private, `images/<id>/<size>.webp`
public), the storage environment variables, and the outbox event types (all consumed by the
worker): `media.image_uploaded`, `media.discarded`, `media.video_clip_requested` (payload checked by
`videoClipRequestedPayloadSchema`: create the Mux clip) and `media.video_asset_unused`
(`videoAssetUnusedPayloadSchema`: delete one Mux asset, e.g. the source once its clip is ready).

## Listings (Step 8)

- `listings`: one row per listing, owned by `seller_id` (never changes). Status flow, enforced by a
  trigger (`listings_status_transition_check`):
  `draft → pending_review → active | rejected`; `rejected → pending_review`;
  `active → reserved | sold | expired`; `reserved → active | sold`; `expired → active` (renewed);
  any published listing → `archived` (deleted by the seller) or `removed` (taken down). Rows are
  always inserted as `draft`.
- Drafts and rejected listings may be incomplete; every other status needs category, title,
  description, condition, price and location (`listings_complete_check`). Further checks: text
  lengths, `min_price_paise ≤ price_paise`, `rejection_reason` (a `listing.rejected.*` code) exactly
  when `rejected`, and the dates each status needs (`submitted_at`, `published_at`, `expires_at`,
  `sold_at`, `archived_at`).
- Location: `location` is the exact point (private: only the seller sees it). `approx_location`
  is generated from it, snapped to a 0.01° grid (about 1 km): buyers only ever get this one, and
  moving the pin inside the same cell reveals nothing new.
- `min_price_paise` (the hidden minimum) is private to the seller too.
- `view_count` is written in batches by the worker; an update that only adds views does not touch
  `updated_at`.
- `listing-events.ts`: the outbox event types (`listing.draft_created`, `listing.updated`,
  `listing.submitted`, `listing.published`, `listing.rejected`, `listing.sold`, `listing.expired`,
  `listing.renewed`, `listing.archived`, `listing.draft_deleted`), `enqueueListingEvent`, and the
  Redis keys the API and the worker share (public listing cache, buffered view counts).

## Favourites and alerts (Step 13)

Migration 0011 (`0011_favorites_alerts`):

- `favorites`: one row per user and saved listing (`price_at_save_paise`; the price-drop alert job
  stores `last_alert_price_paise` + `last_price_alert_at`, both or neither). Indexed by listing
  (price-drop fan-out) and by `(user_id, created_at DESC, listing_id DESC)` (paging).
- `saved_searches`: name (1–60, trimmed), `params` (the public search parameters, as
  `toListingSearchParams` writes them, without cursor/limit), `params_hash` (SHA-256 hex, unique per
  user), `search_params` (the resolved `ListingMatchParams` of `@bholtav/search`), `alerts_enabled`,
  `last_alerted_at`, `last_seen_at`; `updated_at` kept by a trigger.
- `saved_search_matches`: a listing matches a saved search once (`PRIMARY KEY (saved_search_id,
listing_id)`); `notified_at` is set once it was alerted about (or never can be).
- `recently_viewed`: one row per user and listing with `viewed_at`.
- `notifications`: in-app alerts, partitioned by month on `created_at` like `audit_logs` (in
  `MONTHLY_PARTITIONED_TABLES`), `type` is `saved_search.new_matches` or `favorite.price_drop`,
  `data` an object (`notificationSchema` in `@bholtav/validation`), `read_at`. Primary key
  `(id, created_at)`; no foreign key to `users` (like `audit_logs`), so account deletion removes the
  rows explicitly. Unlike `audit_logs`, rows can be updated (marked read) and deleted.
  Step 16 (migration 0015) added the types `offer.received`, `offer.countered`, `offer.accepted`,
  `offer.declined`, `offer.withdrawn`, `offer.expired`, `offer.listing_available`,
  `offer.reservation_ended` and `order.updated` (`NOTIFICATION_TYPE_VALUES`; a compile-time check
  keeps it equal to `NOTIFICATION_TYPES` in `@bholtav/validation`). Chat messages are push only and
  never a row.
- `notification_settings` (Step 16): one row per user (`user_id` primary key, cascade): a push
  switch per category (`push_messages`, `push_offers`, `push_saved_searches`, `push_price_drops`,
  `push_orders`, all on by default) and quiet hours (`quiet_hours_enabled` off by default,
  `quiet_start_minute` 1320 / `quiet_end_minute` 480 = 22:00–08:00, `timezone` `Asia/Kolkata`).
  No row = every default; the API creates the row on the first change.
- `saved-search-events.ts`: `saved_search.created` / `.updated` / `.deleted` outbox events
  (`enqueueSavedSearchEvent`, payload `{ savedSearchId, userId }`).

Accounts are anonymised, not deleted, so the `ON DELETE CASCADE` foreign keys to `users` do not fire
on account deletion: the API deletes the user's rows of these tables itself.

## Chat (Step 14)

Migration 0013 (`0013_chat`):

- `conversations`: one per listing and buyer (`UNIQUE (listing_id, buyer_id)`), `buyer_id <>
seller_id`, and a trigger (`conversations_seller_check`) requires `seller_id` to be the listing's
  seller. It keeps what the chat list needs: the newest message (`last_message_at`, `_id`,
  `_sender_id` (null for system messages), `_type`, `_preview`: the first 120 characters of a text
  message, null for other types), each member's `*_last_read_at` (read receipts) and
  `*_unread_count`. `deal_accepted_at` (Step 15) allows sharing contact details. Deleted with the
  listing. `updated_at` kept by the `set_updated_at` trigger. Indexed by
  `(buyer_id | seller_id, last_message_at DESC, id DESC)` (chat lists) and `listing_id`.
- `messages`: partitioned by month on `created_at` (in `MONTHLY_PARTITIONED_TABLES`), primary key
  `(id, created_at)`, indexed by `(conversation_id, created_at DESC, id DESC)`. `type` `text`
  (`body` 1–2000 characters, trimmed), `image` (`media_id`, a `chat_image` media that cannot be
  removed while used), `offer` / `system` (`data` object). Only system messages have no
  `sender_id`. Deleted with the conversation. Queries must filter on `created_at` (at least the
  conversation's `created_at`) so partitions are pruned.
- `media_purpose` gains `chat_image`. Chat photos are processed like listing photos but their sizes
  are stored under `private/chat-images/<id>/<size>.webp` (`privateImageVariantKey`,
  `imageVariantKeyFor`), never under the public `images/` prefix: clients get presigned GET URLs.
  Rolling 0013 back recreates the enum without `chat_image` and refuses while chat photos exist.
- `chat-events.ts`: the `chat.message_created` outbox event (`enqueueChatEvent`, payload
  `{ conversationId, messageId, senderId, recipientId, type }`, never the text).

Deleted accounts keep their conversations and messages (the other member still sees the chat).

## Offers / bargaining (Step 15)

Migration 0014 (`0014_offers`):

- `marketplace_settings`: one row (`id = 1`, inserted by the migration, cannot be deleted) with the
  configurable numbers of brief §8.3/§8.4: `min_offer_percent` (40), `max_buyer_proposals` (3),
  `offer_expiry_hours` (24), `reservation_hours` (24), `negotiation_cooldown_hours` (6),
  `max_negotiations_per_window` (2) per `negotiation_window_days` (7), `escrow_auto_release_hours`
  (48), `buyer_protection_fee_bps` (200 = 2%). Edited from the admin panel in Step 20.
- `negotiations`: one buyer + the seller on one listing, linked to their chat (`conversation_id`).
  `status` `awaiting_seller` | `awaiting_buyer` (open) | `accepted` | `declined` | `expired` |
  `withdrawn` (final). CHECKs tie `closed_at`, `agreed_price_paise` (accepted), `decline_reason`
  (`by_seller`, `below_minimum` (seller-only), `listing_sold`, `listing_unavailable`) and
  `expires_at` (open) to the status. One open negotiation per listing and buyer (partial unique
  index `negotiations_open_listing_buyer_key`). Trigger `negotiations_check_transition` enforces
  the state machine and the proposal count (+1 only on a buyer counter, at most
  `max_buyer_proposals`); `negotiations_check_members` checks the seller and the conversation.
  `current_offer_id` must be one of its own offers (composite foreign key).
- `offers`: each buyer range (`min_paise`..`max_paise`, optional `message` ≤ 500) and seller counter
  (`price_paise`), whole rupees. At most one `pending` offer per negotiation; only a pending offer
  changes (status, `accepted_price_paise`, `responded_at`, `expires_at`): trigger
  `offers_check_transition`.
- `reservations`: a listing held for the buyer of an accepted negotiation. One active reservation
  per listing (`reservations_active_listing_key`), one per negotiation. `active` → `completed` |
  `expired` | `cancelled` (`cancelled_by` buyer/seller) only (trigger
  `reservations_check_transition`).
- `offer-events.ts`: `offer.negotiation_started`, `offer.countered`, `offer.accepted`,
  `offer.negotiation_closed`, `offer.reservation_ended` outbox events (`enqueueOfferEvent`,
  payload `{ negotiationId, listingId, buyerId, sellerId, status, ... }`, never the hidden minimum).

## Orders + payments (Step 17)

Migration 0016 (`0016_orders`):

- `marketplace_settings` gains `handover_days` (7), `meetup_confirm_hours` (72) and `meetup_days`
  (7).
- `reservations.negotiation_id` is nullable: a "Buy now" reservation (`source = 'buy_now'`) has no
  negotiation (`reservations_source_check`). `reservations_check_transition` is replaced
  accordingly.
- `listings_check_status_transition` also allows `sold → active` (relist after a refunded order;
  the API checks that condition).
- `orders`: one deal per reservation (`orders_reservation_key`), at most one open order per listing
  (`orders_open_listing_key`). `method` `meet_in_person` (free, no Razorpay columns) or `secure_pay`
  (`buyer_fee_paise`, `fee_bps` snapshot, `total = price + fee`). CHECKs tie the timestamps to the
  status (paid ⇔ `paid_at` + `razorpay_payment_id`, completed ⇔ `completed_at`, …). Trigger
  `orders_check_transition`: created `awaiting_meetup` / `awaiting_payment`; awaiting_meetup →
  completed | cancelled; awaiting_payment → paid | cancelled; paid → completed | disputed |
  refunded; disputed → completed | refunded; final statuses only change `refund_status`,
  `refund_id`, `razorpay_transfer_id`. Members must match the listing, reservation and chat.
  Partial indexes per worker timer (payment deadline, auto-complete, meetup deadline, release,
  hand-over deadline).
- `seller_payout_accounts`: the seller's Razorpay Route linked account (IDs, status,
  `requirements`, legal name, email, `pan_last4`, `bank_account_last4`, IFSC,
  `secure_pay_enabled`). The full PAN and bank account number are never stored.
- `payment_events`: append-only (trigger `payment_events_append_only` refuses UPDATE/DELETE) log
  of payment activity; `details` holds sanitised data only.
- `support_tickets`: `order_dispute` / `meetup_problem`, one open (`open` / `in_review`) ticket per
  order.
- Razorpay webhook deliveries are deduplicated in `webhook_events` (provider `razorpay`).
- `order-events.ts`: `order.created`, `order.paid`, `order.payment_failed`, `order.handed_over`,
  `order.marked_completed`, `order.completed`, `order.disputed`, `order.refunded`,
  `order.cancelled` (`enqueueOrderEvent`, payload `{ orderId, listingId, buyerId, sellerId, status,
by }`) and `payout_account.updated` (`enqueuePayoutAccountEvent`).

The rollback refuses while "Buy now" reservations exist.

## Reviews + Trust Score (Step 18)

Migration 0017 (`0017_reviews_trust`):

- `marketplace_settings` gains `review_window_days` (14, 1–60).
- `reviews`: one per member of an order (`reviews_order_reviewer_key`), rating 1–5, optional
  comment (1–1000 characters), `reviewer_role` buyer/seller. Double-blind: `visible_at` stays null
  until both sides rated or the window ended. Trigger `reviews_check_change`: inserted only for a
  `completed` order by its buyer (about the seller) or its seller (about the buyer); only
  `visible_at` may change, and only from null to a time. Indexes: received visible reviews
  (`reviewee_id, visible_at DESC, id DESC`, keyset paging) and hidden reviews (reveal job). Kept
  when an account is deleted (the reviewer is shown as a deleted user).
- `user_trust`: the worker's Trust Score per user (`score` 0–100, `is_new`, `badges`, rating
  average and count, completed sales and purchases, median response time, upheld reports,
  `components` = points per part, `computed_at`, `formula_version`). Deleted with the user.
- `notifications_type_check` gains `review.requested` and `review.received` (column named without
  the table: notifications is partitioned).
- `review-events.ts`: `review.created`, `review.revealed` (`enqueueReviewEvent`, payload
  `{ reviewId, orderId, reviewerId, revieweeId }`) and `trust.score_changed`
  (`enqueueTrustScoreChanged`, payload `{ userId, score, previousScore }`).

The rollback refuses while notifications of the review types exist.

## Moderation + anti-fraud (Step 19)

Migration 0018 (`0018_moderation`):

- `moderation_settings` (one row, `id = 1`, inserted by the migration): new-account limits
  (`new_account_days` 7, 5 published listings per day, 10 active, review from the 3rd listing in
  24 h, 10 new chats and 10 new negotiations per day), `report_auto_hide_threshold` (3),
  `price_below_market_ratio_bps` (3500) with `price_market_min_samples` (10),
  `nsfw_reject_confidence` (90) / `nsfw_review_confidence` (60) and
  `duplicate_image_max_distance` (4). All with range checks; edited in the admin panel (Step 20).
- `banned_terms`: `term`, `normalized` (unique, `normalizeForModeration` of `@bholtav/validation`),
  `severity` (`block` rejects, `review` sends to a moderator), `category`, `active`. The list is in
  [`src/banned-terms-data.ts`](src/banned-terms-data.ts) (English, Hindi, Hinglish) and is
  inserted (missing terms only, matched by normalized text; existing terms keep the severity,
  category and `active` an admin set) with `pnpm db:seed-moderation` (reference data, every
  environment; `pnpm db:seed` runs it too). Matched terms are shown to moderators only.
- `reports`: a report about a listing (`reported_user_id` = its seller) or a user, with a reason,
  optional description (≤ 1000), status `open` → `upheld` | `dismissed` and the case it belongs to.
  One open report per reporter and target (partial unique indexes); nobody can report themselves.
- `moderation_cases`: the moderator queue. Kinds `listing_review` (automatic checks),
  `listing_reports`, `user_reports`; one open case per kind and listing / user (partial unique
  indexes); `reasons` = array of `{ code, detail? }` (details for moderators only); resolution,
  moderator and note when resolved.
- `user_blocks`: `(blocker_id, blocked_id)`, both cascade with the user; index on `blocked_id`
  for the other direction.
- `media`: `phash` (64-bit DCT perceptual hash of listing photos, stored signed) with four
  generated 16-bit parts `phash_part0..3` and partial indexes (multi-index hashing: photos within
  Hamming distance 3 always share a part; at distance 4 a pair with one differing bit in every part
  is missed, which is accepted). Image check results: `moderation_status` (`pending`, `checked`,
  `skipped`, `failed`), `nsfw_confidence` (0–100), `moderation_labels` (top labels, no image data),
  `moderation_checked_at`.
- `listings.rejection_reason` now also holds `moderation.*` codes (category level, what the seller
  sees): required while `rejected`, optional while `removed` or held in `pending_review` by
  moderation, null otherwise. The status trigger also allows `active → pending_review` (hidden by
  reports or re-moderation after an edit) and `active → rejected`.
- `reservations.cancelled_by` gains `moderation` (the listing was removed by a moderator).
- `reviews`: `hidden_at` + `hidden_reason` (a moderator hid an abusive review). The trigger lets
  them be set once, together; hidden reviews leave the profile index and the Trust Score.
- `users`: `suspended_at` + `suspension_reason` (only while suspended; status `suspended` existed).
- `notification_settings.push_listings` (default on) and the notification types
  `listing.rejected` / `listing.removed` (seller alerts).
- `moderation-events.ts`: `report.created`, `moderation.case_opened`, `moderation.case_resolved`,
  `user.suspended`, `user.unsuspended`, `review.hidden` (`enqueueModerationEvent`, typed payloads).

The rollback refuses while rows use the new values (moderation reasons on listings, reservations
cancelled by moderation, notifications of the listing types).

## Admin panel (Step 20)

Migration `0019_admin`:

- `account_status` gains `banned` (permanent, admin only): `users.banned_at` + `ban_reason`
  exactly while banned (`users_ban_check`). `users.suspended_until`: end of a temporary suspension
  (null = until lifted; the worker lifts expired ones, index `users_suspended_until_idx`).
- `device_platform` gains `admin`: admin panel sessions (8 h absolute, 30 min idle; enforced by the
  API). The app sign-in schemas never accept it (`APP_DEVICE_PLATFORMS`).
- `staff_mfa` (TOTP secret encrypted by the API with AES-256-GCM, `enabled_at`, `last_used_step`
  so a code works once) and `staff_recovery_codes` (hashes only, `used_at`).
- `marketplace_settings` gains `listing_active_days` (30), `listing_renew_window_days` (3),
  `saved_search_alert_window_minutes` (60) and `price_drop_alert_min_interval_hours` (24), which
  replace the former environment variables.
- New values: notification types `payout.activated` / `payout.needs_clarification`, order cancel
  reason `support`, ticket statuses `resolved_complete` / `resolved_cancel` (meetup problems), case
  resolution `banned`. Outbox events `user.banned` / `user.unbanned`.
- Indexes for the admin queries: user search (email prefix, phone suffix, display name prefix),
  staff, reports by status, failed payouts, payout accounts by status, audit log by action, and
  daily counts (users, listings published, orders, negotiations).
- Trigger `categories_lock_identity`: a category's slug and parent never change.

The down migration refuses while banned accounts, support-cancelled orders, meetup-resolved tickets,
ban-resolved cases or payout notifications exist; it deletes admin panel sessions.

## Commands

From the repository root (each builds this package first):

```sh
pnpm db:migrate                 # apply pending migrations
pnpm db:status                  # applied / pending
pnpm db:rollback                # undo the last migration
pnpm db:rollback --steps 2      # undo the last two
pnpm db:rollback --all          # undo everything
pnpm db:seed                    # categories + banned terms + development accounts (idempotent; refuses NODE_ENV=production)
pnpm db:seed-categories         # categories only: reference data, allowed in every environment
pnpm db:seed-moderation         # banned terms only: reference data, allowed in every environment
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

`audit_logs` and `notifications` are partitioned by month (UTC). Migrations 0002 and 0011 create a
`DEFAULT` partition and the partitions for the current month and the next three. The worker's daily
maintenance job (and one run at start-up) keeps three months ready (`ensureMonthlyPartitions`). It logs a warning if rows
land in the `DEFAULT` partition: those must be moved before their month's partition can be created.

`dropExpiredPartitions(db, 'notifications', days)` detaches and drops the monthly partitions of
`notifications` whose whole month is older than `days` (NOTIFICATION_RETENTION_DAYS, 90), called
by the same daily job. The `DEFAULT` partition is never dropped, and `audit_logs` and `messages`
are not in `RETENTION_PARTITIONED_TABLES`: they are never dropped by age.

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
