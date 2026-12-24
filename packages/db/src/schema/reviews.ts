import type { ReviewerRole } from '@bholtav/validation';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { timestamptz, uuidV7PrimaryKey } from './columns.js';
import { orders } from './orders.js';
import { users } from './users.js';

/*
 * Reviews + Trust Score (Step 18, brief §2). Migration 0017_reviews_trust.
 *
 * - `reviews`: one rating (1–5 + optional comment) per member of a COMPLETED order. Double-blind
 *   (user decision): `visible_at` stays null until both sides rated or `review_window_days` after
 *   completion passed; then both become visible. Users can never edit or delete a review.
 * - `user_trust`: the Trust Score the worker computes per user (`computeTrustScore` in
 *   @bholtav/validation), plus the counts the seller card and profile show.
 */

/** Longest review comment (MAX_REVIEW_COMMENT_LENGTH in @bholtav/validation). */
const MAX_COMMENT_LENGTH = 1000;

/**
 * A review of one member of an order by the other. Checked by the database whatever the code does
 * (trigger `reviews_check_change`, migration 0017):
 * - inserted only for a `completed` order, by its buyer about its seller (`reviewer_role` buyer)
 *   or by its seller about its buyer (`reviewer_role` seller);
 * - only `visible_at` may change, and only from null to a time; and (Step 19, migration 0018)
 *   `hidden_at` + `hidden_reason`, set once together by a moderator.
 * Users cannot edit or delete reviews (no endpoint does); account deletion keeps them (the
 * reviewer is shown as a deleted user). Moderators hide abusive reviews (`hidden_at`): a hidden
 * review is left out of profiles and of the Trust Score.
 */
export const reviews = pgTable(
  'reviews',
  {
    id: uuidV7PrimaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    reviewerId: uuid('reviewer_id')
      .notNull()
      .references(() => users.id),
    revieweeId: uuid('reviewee_id')
      .notNull()
      .references(() => users.id),
    reviewerRole: text('reviewer_role').$type<ReviewerRole>().notNull(),
    rating: smallint('rating').notNull(),
    comment: text('comment'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    /** When the review became visible to others (null: hidden, double-blind). */
    visibleAt: timestamptz('visible_at'),
    /** When a moderator hid the review (abusive; Step 19). Hidden reviews are never shown. */
    hiddenAt: timestamptz('hidden_at'),
    /** The moderator's internal reason (never shown to users). */
    hiddenReason: text('hidden_reason'),
  },
  (t) => [
    // Also the index for an order's reviews (order_id leads).
    unique('reviews_order_reviewer_key').on(t.orderId, t.reviewerId),
    // A user's received reviews on their profile: newest first, keyset paging on (visible_at, id).
    index('reviews_reviewee_visible_idx')
      .on(t.revieweeId, t.visibleAt.desc(), t.id.desc())
      .where(sql`${t.visibleAt} IS NOT NULL AND ${t.hiddenAt} IS NULL`),
    // The worker's reveal job: hidden reviews, oldest first.
    index('reviews_hidden_created_at_idx')
      .on(t.createdAt)
      .where(sql`${t.visibleAt} IS NULL`),
    check('reviews_reviewer_role_check', sql`${t.reviewerRole} IN ('buyer', 'seller')`),
    check('reviews_rating_check', sql`${t.rating} BETWEEN 1 AND 5`),
    check(
      'reviews_comment_check',
      sql`${t.comment} IS NULL OR char_length(${t.comment}) BETWEEN 1 AND ${sql.raw(String(MAX_COMMENT_LENGTH))}`,
    ),
    check('reviews_members_check', sql`${t.reviewerId} <> ${t.revieweeId}`),
    check(
      'reviews_hidden_check',
      sql`(${t.hiddenAt} IS NULL) = (${t.hiddenReason} IS NULL)
        AND (${t.hiddenReason} IS NULL OR char_length(${t.hiddenReason}) BETWEEN 1 AND 2000)`,
    ),
  ],
);

export type ReviewRow = typeof reviews.$inferSelect;
export type NewReviewRow = typeof reviews.$inferInsert;

/** A part of the score and its points (`TrustComponents` in @bholtav/validation). */
export type TrustComponentsValue = Record<string, number>;

/**
 * A user's Trust Score, written by the worker (`trust-score` queue). No row yet: the user has not
 * been scored (the API shows them as new). Deleted with the user.
 */
export const userTrust = pgTable(
  'user_trust',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 0–100. */
    score: smallint('score').notNull(),
    /** No completed deal yet: shown as "New" instead of the score. */
    isNew: boolean('is_new').notNull(),
    /** `TRUST_BADGES` values. */
    badges: text('badges')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Average of the visible reviews received (null without reviews). */
    ratingAvg: numeric('rating_avg', { precision: 3, scale: 2, mode: 'number' }),
    ratingCount: integer('rating_count').notNull().default(0),
    completedSales: integer('completed_sales').notNull().default(0),
    completedPurchases: integer('completed_purchases').notNull().default(0),
    /** Median first reply as a seller over the last 90 days (null: no replied chats). */
    medianResponseSeconds: integer('median_response_seconds'),
    respondedConversations: integer('responded_conversations').notNull().default(0),
    /** Upheld reports against the user in the last 180 days (Step 19). */
    upheldReports: integer('upheld_reports').notNull().default(0),
    /** Points per part (debugging, admin, "how to improve"). */
    components: jsonb('components').$type<TrustComponentsValue>().notNull().default({}),
    computedAt: timestamptz('computed_at').notNull().defaultNow(),
    formulaVersion: smallint('formula_version').notNull(),
  },
  (t) => [
    // The nightly refresh: oldest scores first.
    index('user_trust_computed_at_idx').on(t.computedAt),
    check('user_trust_score_check', sql`${t.score} BETWEEN 0 AND 100`),
    check(
      'user_trust_rating_check',
      sql`(${t.ratingAvg} IS NULL OR ${t.ratingAvg} BETWEEN 1 AND 5)
        AND (${t.ratingAvg} IS NULL) = (${t.ratingCount} = 0)`,
    ),
    check(
      'user_trust_counts_check',
      sql`${t.ratingCount} >= 0 AND ${t.completedSales} >= 0 AND ${t.completedPurchases} >= 0
        AND ${t.respondedConversations} >= 0 AND ${t.upheldReports} >= 0
        AND (${t.medianResponseSeconds} IS NULL OR ${t.medianResponseSeconds} >= 0)`,
    ),
    check(
      'user_trust_badges_check',
      sql`${t.badges} <@ ARRAY['new', 'phone_verified', 'id_verified', 'top_rated', 'quick_responder', 'experienced_seller']::text[]`,
    ),
    check('user_trust_components_check', sql`jsonb_typeof(${t.components}) = 'object'`),
    check('user_trust_formula_version_check', sql`${t.formulaVersion} >= 1`),
  ],
);

export type UserTrustRow = typeof userTrust.$inferSelect;
export type NewUserTrustRow = typeof userTrust.$inferInsert;
