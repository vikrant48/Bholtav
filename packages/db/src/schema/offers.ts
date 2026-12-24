import type { OfferStatus } from '@bholtav/shared-types';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { conversations } from './chat.js';
import { auditTimestamps, timestamptz, uuidV7PrimaryKey } from './columns.js';
import { listings } from './listings.js';
import { users } from './users.js';

/*
 * Bargaining (Step 15, brief §2 "Bargaining rules" and §8.4). Migration 0014_offers.
 *
 * - `marketplace_settings`: the one row of configurable numbers (offer %, rounds, timers, fees).
 * - `negotiations`: one buyer + the seller on one listing. Status machine enforced by a trigger.
 * - `offers`: each buyer range proposal and seller counter of a negotiation.
 * - `reservations`: a listing held for the buyer of an accepted negotiation.
 *
 * Never returned to other users: the listing's hidden minimum (`listings.min_price_paise`). A
 * negotiation auto-declined below it has `decline_reason = 'below_minimum'`, which only the seller
 * may see.
 */

/** Price bounds of every amount column (whole rupees, like `listings_price_check`). */
const PRICE_CHECK = (column: AnyPgColumn) =>
  sql`${column} BETWEEN 100 AND 10000000000 AND ${column} % 100 = 0`;

/** Longest note a buyer may add to a proposal (MAX_OFFER_MESSAGE_LENGTH in @bholtav/validation). */
const OFFER_MESSAGE_LENGTH = 500;

/**
 * The configurable marketplace numbers (brief §8.3 and §8.4): one row (`id = 1`), inserted by the
 * migration with the defaults. Services read it (cached ≤ 60 s); the admin panel edits it (Step 20),
 * including the listing and alert timings that were environment variables before Step 20.
 */
export const marketplaceSettings = pgTable(
  'marketplace_settings',
  {
    id: smallint('id').primaryKey().default(1),
    /** A buyer's range minimum must be at least this % of the asking price. */
    minOfferPercent: smallint('min_offer_percent').notNull().default(40),
    /** Buyer proposals per negotiation (the first offer is the first one). */
    maxBuyerProposals: smallint('max_buyer_proposals').notNull().default(3),
    /** A pending proposal or counter expires after this many hours. */
    offerExpiryHours: smallint('offer_expiry_hours').notNull().default(24),
    /** An accepted deal reserves the listing for this many hours. */
    reservationHours: smallint('reservation_hours').notNull().default(24),
    /** After a decline, expiry or withdraw: hours before the buyer may start again. */
    negotiationCooldownHours: smallint('negotiation_cooldown_hours').notNull().default(6),
    /** Negotiations per buyer and listing within `negotiation_window_days` (rolling). */
    maxNegotiationsPerWindow: smallint('max_negotiations_per_window').notNull().default(2),
    negotiationWindowDays: smallint('negotiation_window_days').notNull().default(7),
    /** Secure Pay: money is released to the seller this long after delivery (Step 17). */
    escrowAutoReleaseHours: smallint('escrow_auto_release_hours').notNull().default(48),
    /** Secure Pay buyer protection fee in basis points (200 = 2%, Step 17). */
    buyerProtectionFeeBps: integer('buyer_protection_fee_bps').notNull().default(200),
    /** Secure Pay: days the seller has after payment to mark "handed over", else a refund (Step 17). */
    handoverDays: smallint('handover_days').notNull().default(7),
    /** Meet in person: hours the other side has to confirm after one marks completed (Step 17). */
    meetupConfirmHours: smallint('meetup_confirm_hours').notNull().default(72),
    /** Meet in person: days after the order before it is cancelled when nobody marked it (Step 17). */
    meetupDays: smallint('meetup_days').notNull().default(7),
    /** Days after an order is completed during which both sides may rate each other (Step 18). */
    reviewWindowDays: smallint('review_window_days').notNull().default(14),
    /** Days a listing stays active after it is approved or renewed (Step 20; was LISTING_ACTIVE_DAYS). */
    listingActiveDays: smallint('listing_active_days').notNull().default(30),
    /** A live listing can be renewed when it has at most this many days left (Step 20). */
    listingRenewWindowDays: smallint('listing_renew_window_days').notNull().default(3),
    /** Saved-search alerts: at most one per saved search in this many minutes (Step 20). */
    savedSearchAlertWindowMinutes: smallint('saved_search_alert_window_minutes')
      .notNull()
      .default(60),
    /** Price-drop alerts: at most one per saved listing in this many hours (Step 20). */
    priceDropAlertMinIntervalHours: smallint('price_drop_alert_min_interval_hours')
      .notNull()
      .default(24),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('marketplace_settings_single_row_check', sql`${t.id} = 1`),
    check(
      'marketplace_settings_min_offer_percent_check',
      sql`${t.minOfferPercent} BETWEEN 1 AND 100`,
    ),
    check(
      'marketplace_settings_max_buyer_proposals_check',
      sql`${t.maxBuyerProposals} BETWEEN 1 AND 10`,
    ),
    check(
      'marketplace_settings_offer_expiry_hours_check',
      sql`${t.offerExpiryHours} BETWEEN 1 AND 720`,
    ),
    check(
      'marketplace_settings_reservation_hours_check',
      sql`${t.reservationHours} BETWEEN 1 AND 720`,
    ),
    check(
      'marketplace_settings_negotiation_cooldown_hours_check',
      sql`${t.negotiationCooldownHours} BETWEEN 0 AND 720`,
    ),
    check(
      'marketplace_settings_max_negotiations_per_window_check',
      sql`${t.maxNegotiationsPerWindow} BETWEEN 1 AND 100`,
    ),
    check(
      'marketplace_settings_negotiation_window_days_check',
      sql`${t.negotiationWindowDays} BETWEEN 1 AND 365`,
    ),
    check(
      'marketplace_settings_escrow_auto_release_hours_check',
      sql`${t.escrowAutoReleaseHours} BETWEEN 1 AND 720`,
    ),
    check(
      'marketplace_settings_buyer_protection_fee_bps_check',
      sql`${t.buyerProtectionFeeBps} BETWEEN 0 AND 10000`,
    ),
    check('marketplace_settings_handover_days_check', sql`${t.handoverDays} BETWEEN 1 AND 60`),
    check(
      'marketplace_settings_meetup_confirm_hours_check',
      sql`${t.meetupConfirmHours} BETWEEN 1 AND 720`,
    ),
    check('marketplace_settings_meetup_days_check', sql`${t.meetupDays} BETWEEN 1 AND 60`),
    check(
      'marketplace_settings_review_window_days_check',
      sql`${t.reviewWindowDays} BETWEEN 1 AND 60`,
    ),
    check(
      'marketplace_settings_listing_active_days_check',
      sql`${t.listingActiveDays} BETWEEN 1 AND 365`,
    ),
    check(
      'marketplace_settings_listing_renew_window_days_check',
      sql`${t.listingRenewWindowDays} BETWEEN 1 AND 30 AND ${t.listingRenewWindowDays} <= ${t.listingActiveDays}`,
    ),
    check(
      'marketplace_settings_saved_search_alert_window_minutes_check',
      sql`${t.savedSearchAlertWindowMinutes} BETWEEN 1 AND 1440`,
    ),
    check(
      'marketplace_settings_price_drop_alert_min_interval_hours_check',
      sql`${t.priceDropAlertMinIntervalHours} BETWEEN 0 AND 720`,
    ),
  ],
);

export type MarketplaceSettingsRow = typeof marketplaceSettings.$inferSelect;

/** Statuses of a negotiation (`OfferStatus` in @bholtav/shared-types). */
export type NegotiationStatus = OfferStatus;

/** Why a negotiation was declined. `below_minimum` is shown to the seller only. */
export const NEGOTIATION_DECLINE_REASONS = Object.freeze([
  'by_seller',
  'below_minimum',
  'listing_sold',
  'listing_unavailable',
] as const);
export type NegotiationDeclineReason = (typeof NEGOTIATION_DECLINE_REASONS)[number];

/** Kinds of `offers` rows. */
export const OFFER_KINDS = Object.freeze(['buyer_range', 'seller_counter'] as const);
export type OfferKind = (typeof OFFER_KINDS)[number];

/** Statuses of an `offers` row (a proposal or counter). Only `pending` can change. */
export const OFFER_ROW_STATUSES = Object.freeze([
  'pending',
  'accepted',
  'countered',
  'declined',
  'expired',
  'withdrawn',
  'superseded',
] as const);
export type OfferRowStatus = (typeof OFFER_ROW_STATUSES)[number];

/** Statuses of a reservation. Only `active` can change. */
export const RESERVATION_STATUSES = Object.freeze([
  'active',
  'completed',
  'expired',
  'cancelled',
] as const);
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/**
 * How a reservation was made: an accepted negotiation (`offer`) or "Buy now" at the asking price
 * (`buy_now`, Step 17: no negotiation).
 */
export const RESERVATION_SOURCES = Object.freeze(['offer', 'buy_now'] as const);
export type ReservationSource = (typeof RESERVATION_SOURCES)[number];

/** Who cancelled a reservation (`moderation`: the listing was removed by a moderator, Step 19). */
export const RESERVATION_CANCELLERS = Object.freeze(['buyer', 'seller', 'moderation'] as const);
export type ReservationCanceller = (typeof RESERVATION_CANCELLERS)[number];

/**
 * A negotiation: one buyer and the seller on one listing (brief §8.4). Open while
 * `awaiting_seller` / `awaiting_buyer` (at most one open per listing and buyer); every other status
 * is final. Its proposals and counters are in `offers`; `current_offer_id` is the newest one and
 * `expires_at` the deadline of the pending one (null once closed).
 *
 * Checked by the database whatever the code does:
 * - status ↔ `closed_at`, `agreed_price_paise`, `decline_reason`, `expires_at` (CHECK);
 * - transitions and `proposals` (trigger `negotiations_check_transition`, migration 0014):
 *   awaiting_seller → awaiting_buyer | accepted | declined | expired | withdrawn;
 *   awaiting_buyer → awaiting_seller (a buyer counter: proposals + 1, at most
 *   `marketplace_settings.max_buyer_proposals`) | accepted | expired | withdrawn |
 *   declined (`below_minimum` for an auto-declined buyer counter, proposals + 1;
 *   `listing_sold` / `listing_unavailable`); closed statuses are final. A negotiation is created
 *   `awaiting_seller`, or `declined` / `below_minimum` (auto-declined first offer), with
 *   `proposals = 1`. Listing, buyer, seller and conversation never change.
 * - seller = the listing's seller, and the conversation is the chat of this listing and buyer
 *   (trigger `negotiations_check_members`).
 */
export const negotiations = pgTable(
  'negotiations',
  {
    id: uuidV7PrimaryKey(),
    listingId: uuid('listing_id')
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
    buyerId: uuid('buyer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    status: text('status').$type<NegotiationStatus>().notNull().default('awaiting_seller'),
    /** Set iff `declined`. */
    declineReason: text('decline_reason').$type<NegotiationDeclineReason>(),
    /** Buyer proposals so far (the first offer is 1). */
    proposals: smallint('proposals').notNull().default(1),
    /** Set iff `accepted`. */
    agreedPricePaise: bigint('agreed_price_paise', { mode: 'number' }),
    /** The newest offer (null only between inserting the negotiation and its first offer). */
    currentOfferId: uuid('current_offer_id'),
    /** Deadline of the pending offer while open; null once closed. */
    expiresAt: timestamptz('expires_at'),
    ...auditTimestamps(),
    /** Set iff closed (any status but awaiting_seller / awaiting_buyer). */
    closedAt: timestamptz('closed_at'),
  },
  (t) => [
    // One open negotiation per buyer and listing (brief §2).
    uniqueIndex('negotiations_open_listing_buyer_key')
      .on(t.listingId, t.buyerId)
      .where(sql`${t.status} IN ('awaiting_seller', 'awaiting_buyer')`),
    // The negotiations of a listing (backup buyers, closing on sale).
    index('negotiations_listing_status_idx').on(t.listingId, t.status),
    // A buyer's negotiations (cooldown, rolling limit, "my offers").
    index('negotiations_buyer_created_at_idx').on(t.buyerId, t.createdAt.desc()),
    // A seller's negotiations, recently changed first.
    index('negotiations_seller_updated_at_idx').on(t.sellerId, t.updatedAt.desc()),
    // Admin dashboard (Step 20): negotiations started per day.
    index('negotiations_created_at_idx').on(t.createdAt),
    // Expiry sweep (worker).
    index('negotiations_open_expires_at_idx')
      .on(t.expiresAt)
      .where(sql`${t.status} IN ('awaiting_seller', 'awaiting_buyer')`),
    // The current offer belongs to this negotiation.
    foreignKey({
      name: 'negotiations_current_offer_fk',
      columns: [t.currentOfferId, t.id],
      foreignColumns: [offers.id, offers.negotiationId],
    }),
    check(
      'negotiations_status_check',
      sql`${t.status} IN ('awaiting_seller', 'awaiting_buyer', 'accepted', 'declined', 'expired', 'withdrawn')`,
    ),
    check(
      'negotiations_decline_reason_check',
      sql`(${t.status} = 'declined') = (${t.declineReason} IS NOT NULL)
        AND (${t.declineReason} IS NULL
          OR ${t.declineReason} IN ('by_seller', 'below_minimum', 'listing_sold', 'listing_unavailable'))`,
    ),
    check('negotiations_proposals_check', sql`${t.proposals} BETWEEN 1 AND 10`),
    check(
      'negotiations_agreed_price_check',
      sql`(${t.status} = 'accepted') = (${t.agreedPricePaise} IS NOT NULL)
        AND (${t.agreedPricePaise} IS NULL OR (${PRICE_CHECK(t.agreedPricePaise)}))`,
    ),
    check(
      'negotiations_closed_check',
      sql`(${t.status} IN ('awaiting_seller', 'awaiting_buyer')) = (${t.closedAt} IS NULL)
        AND (${t.status} IN ('awaiting_seller', 'awaiting_buyer')) = (${t.expiresAt} IS NOT NULL)`,
    ),
    check('negotiations_members_check', sql`${t.buyerId} <> ${t.sellerId}`),
  ],
);

export type Negotiation = typeof negotiations.$inferSelect;
export type NewNegotiation = typeof negotiations.$inferInsert;

/**
 * One step of a negotiation: a buyer's price range (`buyer_range`: `min_paise`..`max_paise` and an
 * optional `message`) or a seller's counter (`seller_counter`: `price_paise`). At most one pending
 * offer per negotiation. Only a pending offer changes, and only its status (+ `accepted_price_paise`
 * and `responded_at`): trigger `offers_check_transition`. Created `pending`, or `declined` (an
 * auto-declined proposal).
 */
export const offers = pgTable(
  'offers',
  {
    id: uuidV7PrimaryKey(),
    negotiationId: uuid('negotiation_id')
      .notNull()
      .references((): AnyPgColumn => negotiations.id, { onDelete: 'cascade' }),
    /** The buyer proposal number this offer belongs to (1..max_buyer_proposals). */
    round: smallint('round').notNull(),
    kind: text('kind').$type<OfferKind>().notNull(),
    minPaise: bigint('min_paise', { mode: 'number' }),
    maxPaise: bigint('max_paise', { mode: 'number' }),
    pricePaise: bigint('price_paise', { mode: 'number' }),
    message: text('message'),
    status: text('status').$type<OfferRowStatus>().notNull().default('pending'),
    /** Set iff `accepted`: the agreed price. */
    acceptedPricePaise: bigint('accepted_price_paise', { mode: 'number' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
    /** When it stopped being pending (set iff not pending). */
    respondedAt: timestamptz('responded_at'),
  },
  (t) => [
    // Target of negotiations_current_offer_fk.
    unique('offers_id_negotiation_key').on(t.id, t.negotiationId),
    uniqueIndex('offers_pending_negotiation_key')
      .on(t.negotiationId)
      .where(sql`${t.status} = 'pending'`),
    index('offers_negotiation_created_at_idx').on(t.negotiationId, t.createdAt),
    check('offers_round_check', sql`${t.round} BETWEEN 1 AND 10`),
    check(
      'offers_status_check',
      sql`${t.status} IN ('pending', 'accepted', 'countered', 'declined', 'expired', 'withdrawn', 'superseded')`,
    ),
    check(
      'offers_content_check',
      sql`CASE ${t.kind}
        WHEN 'buyer_range' THEN ${t.minPaise} IS NOT NULL AND ${t.maxPaise} IS NOT NULL
          AND ${t.pricePaise} IS NULL AND ${PRICE_CHECK(t.minPaise)} AND ${PRICE_CHECK(t.maxPaise)}
          AND ${t.minPaise} <= ${t.maxPaise}
        WHEN 'seller_counter' THEN ${t.pricePaise} IS NOT NULL AND ${t.minPaise} IS NULL
          AND ${t.maxPaise} IS NULL AND ${t.message} IS NULL AND ${PRICE_CHECK(t.pricePaise)}
        ELSE false
      END`,
    ),
    check(
      'offers_message_check',
      sql`${t.message} IS NULL OR (char_length(${t.message}) BETWEEN 1 AND ${sql.raw(String(OFFER_MESSAGE_LENGTH))}
        AND ${t.message} = btrim(${t.message}))`,
    ),
    check(
      'offers_accepted_price_check',
      sql`(${t.status} = 'accepted') = (${t.acceptedPricePaise} IS NOT NULL)
        AND (${t.acceptedPricePaise} IS NULL OR (${PRICE_CHECK(t.acceptedPricePaise)}))`,
    ),
    check('offers_responded_at_check', sql`(${t.status} = 'pending') = (${t.respondedAt} IS NULL)`),
  ],
);

export type Offer = typeof offers.$inferSelect;
export type NewOffer = typeof offers.$inferInsert;

/**
 * A listing held for one buyer (brief §2 "On accept"): the buyer of an accepted negotiation
 * (`source = 'offer'`), or a "Buy now" buyer (`source = 'buy_now'`, Step 17, no negotiation), for
 * `reservation_hours` (a meet-in-person order extends it to the order's meetup deadline). At most
 * one active reservation per listing. Ends `completed` (sold), `expired` (worker) or `cancelled`
 * (buyer or seller); only an active reservation changes (trigger `reservations_check_transition`).
 * Listing and buyer are the negotiation's when there is one (trigger).
 */
export const reservations = pgTable(
  'reservations',
  {
    id: uuidV7PrimaryKey(),
    listingId: uuid('listing_id')
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
    buyerId: uuid('buyer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The accepted negotiation; null for a "Buy now" reservation. */
    negotiationId: uuid('negotiation_id')
      .unique('reservations_negotiation_key')
      .references(() => negotiations.id, { onDelete: 'cascade' }),
    source: text('source').$type<ReservationSource>().notNull().default('offer'),
    pricePaise: bigint('price_paise', { mode: 'number' }).notNull(),
    status: text('status').$type<ReservationStatus>().notNull().default('active'),
    /** Set iff `cancelled`. */
    cancelledBy: text('cancelled_by').$type<ReservationCanceller>(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
    /** Set iff not active. */
    endedAt: timestamptz('ended_at'),
  },
  (t) => [
    uniqueIndex('reservations_active_listing_key')
      .on(t.listingId)
      .where(sql`${t.status} = 'active'`),
    // Expiry sweep (worker).
    index('reservations_active_expires_at_idx')
      .on(t.expiresAt)
      .where(sql`${t.status} = 'active'`),
    index('reservations_buyer_id_idx').on(t.buyerId),
    check(
      'reservations_status_check',
      sql`${t.status} IN ('active', 'completed', 'expired', 'cancelled')`,
    ),
    check(
      'reservations_cancelled_by_check',
      sql`(${t.status} = 'cancelled') = (${t.cancelledBy} IS NOT NULL)
        AND (${t.cancelledBy} IS NULL OR ${t.cancelledBy} IN ('buyer', 'seller', 'moderation'))`,
    ),
    check('reservations_ended_at_check', sql`(${t.status} = 'active') = (${t.endedAt} IS NULL)`),
    check('reservations_price_check', PRICE_CHECK(t.pricePaise)),
    check(
      'reservations_source_check',
      sql`${t.source} IN ('offer', 'buy_now') AND (${t.source} = 'offer') = (${t.negotiationId} IS NOT NULL)`,
    ),
  ],
);

export type Reservation = typeof reservations.$inferSelect;
export type NewReservation = typeof reservations.$inferInsert;
