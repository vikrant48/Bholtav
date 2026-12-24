import { Inject, Injectable } from '@nestjs/common';
import { type Database, eq, type NewUserTrustRow, sql, type Tx, userTrust } from '@bholtav/db';
import type { AccountStatus } from '@bholtav/shared-types';
import { REPORT_WINDOW_DAYS, RESPONSE_WINDOW_DAYS } from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';
import type { RawResponseTime, RawTrustFacts, VisibleTrust } from './trust-inputs.js';

/** The facts of one user, and whether the account still exists. */
export interface UserTrustFacts extends RawTrustFacts {
  readonly status: AccountStatus;
}

/** A review that just became visible. */
export type RevealedReview = {
  readonly reviewId: string;
  readonly orderId: string;
  readonly reviewerId: string;
  readonly revieweeId: string;
};

/** What the `review.requested` notifications of a completed order need. */
export type CompletedOrderContext = {
  readonly buyerId: string;
  readonly sellerId: string;
  readonly listingTitle: string;
  readonly buyerName: string | null;
  readonly sellerName: string | null;
  /** False when the review window already ended (e.g. an old event delivered late). */
  readonly reviewOpen: boolean;
};

/** What the `review.received` notification of a revealed review needs. */
export interface RevealedReviewContext {
  readonly revieweeId: string;
  readonly orderId: string;
  readonly rating: number;
  readonly listingTitle: string;
  readonly reviewerName: string | null;
}

/** "Active recently": a listing, order or chat of the user in this many days. */
export const TRUST_REFRESH_ACTIVE_DAYS = 180;
/** A score older than this many hours is refreshed by the nightly job. */
export const TRUST_REFRESH_AFTER_HOURS = 24;

/**
 * Database work of reviews + Trust Score in the worker (Step 18). Scores are gathered from the
 * primary (jobs run right after the commits that ask for them); the nightly refresh lists users
 * from the replica.
 *
 * Never reads phone numbers, emails, exact locations or hidden prices: only whether a phone / email
 * is verified.
 */
@Injectable()
export class TrustRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  // ── Trust Score inputs ────────────────────────────────────────────────

  /**
   * Verifications, visible reviews received (reviews hidden by moderation do not count, Step 19),
   * completed deals and account age.
   */
  async facts(userId: string): Promise<UserTrustFacts | undefined> {
    const result = await this.database.primary.execute<{
      status: AccountStatus;
      accountCreatedAt: Date | string;
      phoneVerified: boolean;
      emailVerified: boolean;
      idVerified: boolean;
      ratingCount: number | string;
      ratingSum: number | string;
      completedSales: number | string;
      completedPurchases: number | string;
    }>(sql`
      SELECT
        u.status,
        u.created_at AS "accountCreatedAt",
        u.phone_verified_at IS NOT NULL AS "phoneVerified",
        u.email_verified_at IS NOT NULL AS "emailVerified",
        EXISTS (
          SELECT 1 FROM seller_payout_accounts p
          WHERE p.user_id = u.id AND p.status = 'activated'
        ) AS "idVerified",
        r.count AS "ratingCount",
        r.sum AS "ratingSum",
        (SELECT count(*) FROM orders o WHERE o.seller_id = u.id AND o.status = 'completed')
          AS "completedSales",
        (SELECT count(*) FROM orders o WHERE o.buyer_id = u.id AND o.status = 'completed')
          AS "completedPurchases"
      FROM users u
      CROSS JOIN LATERAL (
        SELECT count(*) AS count, coalesce(sum(rv.rating), 0) AS sum
        FROM reviews rv
        WHERE rv.reviewee_id = u.id AND rv.visible_at IS NOT NULL AND rv.hidden_at IS NULL
      ) r
      WHERE u.id = ${userId}::uuid`);
    return result.rows[0];
  }

  /**
   * Median first reply as the SELLER over the last `RESPONSE_WINDOW_DAYS`: per conversation, the
   * time from the buyer's first message in the window to the seller's first message after it.
   * Conversations the seller never answered are not counted. `messages` is partitioned by month:
   * every read filters on `created_at`, so old partitions are pruned.
   */
  async responseTime(userId: string): Promise<RawResponseTime> {
    const since = sql`now() - make_interval(days => ${RESPONSE_WINDOW_DAYS})`;
    const result = await this.database.primary.execute<{
      medianSeconds: number | string | null;
      replied: number | string;
    }>(sql`
      WITH asked AS (
        SELECT c.id, first_ask.at AS asked_at
        FROM conversations c
        CROSS JOIN LATERAL (
          SELECT m.created_at AS at
          FROM messages m
          WHERE m.conversation_id = c.id
            AND m.sender_id = c.buyer_id
            AND m.created_at >= ${since}
            AND m.created_at >= c.created_at
          ORDER BY m.created_at
          LIMIT 1
        ) first_ask
        WHERE c.seller_id = ${userId}::uuid AND c.last_message_at >= ${since}
      ),
      replied AS (
        SELECT extract(epoch FROM (reply.at - a.asked_at))::float8 AS seconds
        FROM asked a
        CROSS JOIN LATERAL (
          SELECT m.created_at AS at
          FROM messages m
          WHERE m.conversation_id = a.id
            AND m.sender_id = ${userId}::uuid
            AND m.created_at >= a.asked_at
          ORDER BY m.created_at
          LIMIT 1
        ) reply
      )
      SELECT
        percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds) AS "medianSeconds",
        count(*) AS replied
      FROM replied`);
    return result.rows[0] ?? { medianSeconds: null, replied: 0 };
  }

  /**
   * Reports against the user that a moderator upheld in the last `REPORT_WINDOW_DAYS` (180), by
   * resolution time (Step 19; index `reports_reported_user_status_idx`).
   */
  async upheldReports(userId: string): Promise<number> {
    const result = await this.database.primary.execute<{ count: number | string }>(sql`
      SELECT count(*) AS count
      FROM reports
      WHERE reported_user_id = ${userId}::uuid
        AND status = 'upheld'
        AND resolved_at >= now() - make_interval(days => ${REPORT_WINDOW_DAYS})`);
    return Number(result.rows[0]?.count ?? 0);
  }

  /** The users reported in the reports of a moderation case (Step 19). */
  async reportedUsersOfCase(caseId: string): Promise<string[]> {
    const result = await this.database.primary.execute<{ userId: string }>(sql`
      SELECT DISTINCT reported_user_id AS "userId" FROM reports WHERE case_id = ${caseId}::uuid`);
    return result.rows.map((row) => row.userId);
  }

  // ── user_trust ────────────────────────────────────────────────────────

  /** Locks the stored score of a user (if any) and returns what others see of it. */
  async lockTrust(tx: Tx, userId: string): Promise<VisibleTrust | undefined> {
    const [row] = await tx
      .select({ score: userTrust.score, isNew: userTrust.isNew, badges: userTrust.badges })
      .from(userTrust)
      .where(eq(userTrust.userId, userId))
      .for('update');
    return row;
  }

  /** Writes a user's score (insert or replace). */
  async upsertTrust(tx: Tx, row: NewUserTrustRow): Promise<void> {
    const { userId: _userId, ...values } = row;
    await tx.insert(userTrust).values(row).onConflictDoUpdate({
      target: userTrust.userId,
      set: values,
    });
  }

  /** Removes the score of a deleted account. True when there was one. */
  async deleteTrust(userId: string): Promise<boolean> {
    const rows = await this.database.primary
      .delete(userTrust)
      .where(eq(userTrust.userId, userId))
      .returning({ userId: userTrust.userId });
    return rows.length > 0;
  }

  // ── Review reveal ─────────────────────────────────────────────────────

  /**
   * Makes up to `limit` hidden reviews visible whose order's review window ended
   * (`completed_at + review_window_days`), oldest first. Rows locked by the API (a second review
   * being written) are skipped and handled by the next run. Call it in a transaction and write the
   * `review.revealed` events in the same one.
   */
  async revealDueReviews(tx: Tx, limit: number): Promise<RevealedReview[]> {
    const result = await tx.execute<RevealedReview>(sql`
      WITH settings AS (
        SELECT review_window_days FROM marketplace_settings WHERE id = 1
      ),
      due AS (
        SELECT r.id
        FROM reviews r
        JOIN orders o ON o.id = r.order_id
        CROSS JOIN settings s
        WHERE r.visible_at IS NULL
          AND o.completed_at + make_interval(days => s.review_window_days::int) <= now()
        ORDER BY r.created_at, r.id
        LIMIT ${limit}
        FOR UPDATE OF r SKIP LOCKED
      )
      UPDATE reviews r
      SET visible_at = now()
      FROM due
      WHERE r.id = due.id AND r.visible_at IS NULL
      RETURNING r.id AS "reviewId", r.order_id AS "orderId", r.reviewer_id AS "reviewerId",
        r.reviewee_id AS "revieweeId"`);
    return result.rows;
  }

  // ── Notifications ─────────────────────────────────────────────────────

  /** The members, names and listing of a completed order (undefined: not completed). */
  async completedOrderContext(orderId: string): Promise<CompletedOrderContext | undefined> {
    const result = await this.database.primary.execute<CompletedOrderContext>(sql`
      SELECT
        o.buyer_id AS "buyerId",
        o.seller_id AS "sellerId",
        coalesce(l.title, '') AS "listingTitle",
        bp.display_name AS "buyerName",
        sp.display_name AS "sellerName",
        o.completed_at + make_interval(days => s.review_window_days::int) > now() AS "reviewOpen"
      FROM orders o
      JOIN listings l ON l.id = o.listing_id
      CROSS JOIN (SELECT review_window_days FROM marketplace_settings WHERE id = 1) s
      LEFT JOIN profiles bp ON bp.user_id = o.buyer_id
      LEFT JOIN profiles sp ON sp.user_id = o.seller_id
      WHERE o.id = ${orderId}::uuid AND o.status = 'completed' AND o.completed_at IS NOT NULL`);
    return result.rows[0];
  }

  /** The rating, reviewer name and listing of a VISIBLE review (undefined: hidden or missing). */
  async revealedReviewContext(reviewId: string): Promise<RevealedReviewContext | undefined> {
    const result = await this.database.primary.execute<{
      revieweeId: string;
      orderId: string;
      rating: number | string;
      listingTitle: string;
      reviewerName: string | null;
    }>(sql`
      SELECT
        r.reviewee_id AS "revieweeId",
        r.order_id AS "orderId",
        r.rating,
        coalesce(l.title, '') AS "listingTitle",
        p.display_name AS "reviewerName"
      FROM reviews r
      JOIN orders o ON o.id = r.order_id
      JOIN listings l ON l.id = o.listing_id
      LEFT JOIN profiles p ON p.user_id = r.reviewer_id
      WHERE r.id = ${reviewId}::uuid AND r.visible_at IS NOT NULL AND r.hidden_at IS NULL`);
    const row = result.rows[0];
    return row === undefined ? undefined : { ...row, rating: Number(row.rating) };
  }

  // ── Nightly refresh ───────────────────────────────────────────────────

  /**
   * Up to `limit` active users after `afterId` (ID order, keyset paging) whose score is missing or
   * older than `TRUST_REFRESH_AFTER_HOURS` and who were active in the last
   * `TRUST_REFRESH_ACTIVE_DAYS` (a listing, an order or a chat). From the replica.
   */
  async staleActiveUsers(afterId: string | null, limit: number): Promise<string[]> {
    const active = sql`now() - make_interval(days => ${TRUST_REFRESH_ACTIVE_DAYS})`;
    const result = await this.database.replica.execute<{ id: string }>(sql`
      SELECT u.id
      FROM users u
      LEFT JOIN user_trust t ON t.user_id = u.id
      WHERE u.status = 'active'
        ${afterId === null ? sql`` : sql`AND u.id > ${afterId}::uuid`}
        AND (
          t.user_id IS NULL
          OR t.computed_at < now() - make_interval(hours => ${TRUST_REFRESH_AFTER_HOURS})
        )
        AND (
          EXISTS (SELECT 1 FROM listings l WHERE l.seller_id = u.id AND l.updated_at >= ${active})
          OR EXISTS (
            SELECT 1 FROM orders o
            WHERE (o.buyer_id = u.id OR o.seller_id = u.id) AND o.created_at >= ${active}
          )
          OR EXISTS (
            SELECT 1 FROM conversations c
            WHERE (c.buyer_id = u.id OR c.seller_id = u.id) AND c.last_message_at >= ${active}
          )
        )
      ORDER BY u.id
      LIMIT ${limit}`);
    return result.rows.map((row) => row.id);
  }
}
