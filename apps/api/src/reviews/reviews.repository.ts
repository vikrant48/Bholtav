import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  type Database,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  media,
  type Media,
  type NewReviewRow,
  type OrderRow,
  orders,
  profiles,
  type ReviewRow,
  reviews,
  sql,
  type Tx,
  users,
} from '@bholtav/db';
import type { AccountStatus } from '@bholtav/shared-types';
import { afterKeyset, exactTimestamp, type TimeKeyset } from '../common/keyset.js';
import { DATABASE } from '../database/database.module.js';

type Executor = Database['primary'] | Tx;

/** A review with what its view shows of the reviewer (never contact details). */
export interface ReviewRecord {
  readonly review: ReviewRow;
  readonly reviewerStatus: AccountStatus;
  readonly reviewerName: string | null;
  readonly reviewerAvatar: Media | null;
}

/** A visible review with its `visible_at` at full precision (list cursors). */
export interface TimedReviewRecord {
  readonly record: ReviewRecord;
  readonly visibleAtExact: string;
}

/**
 * Reviews (Step 18). Writes run under the order's row lock (`FOR UPDATE`), so the two members'
 * reviews of one order are serialised and the second one reveals both. The database trigger
 * `reviews_check_change` refuses reviews of orders that are not completed, wrong roles, and any
 * change except revealing.
 */
@Injectable()
export class ReviewsRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  /** The database clock, read after the lock (rules are checked against it, as for orders). */
  async clock(tx: Tx): Promise<Date> {
    const result = await tx.execute<{ now: Date | string }>(sql`SELECT clock_timestamp() AS now`);
    const value = result.rows[0]?.now;
    if (value === undefined) throw new Error('clock_timestamp() returned no row');
    return value instanceof Date ? value : new Date(value);
  }

  /**
   * Locks the order row (`FOR UPDATE`). A completed order no longer changes, so no other lock is
   * needed (the lock order listing → … → order is kept: nothing else is locked before it).
   */
  async lockOrder(tx: Tx, orderId: string): Promise<OrderRow | undefined> {
    const [row] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    return row;
  }

  async findOfOrderBy(
    executor: Executor,
    orderId: string,
    reviewerId: string,
  ): Promise<ReviewRow | undefined> {
    const [row] = await executor
      .select()
      .from(reviews)
      .where(and(eq(reviews.orderId, orderId), eq(reviews.reviewerId, reviewerId)));
    return row;
  }

  async insert(tx: Tx, values: NewReviewRow): Promise<ReviewRow> {
    const [row] = await tx.insert(reviews).values(values).returning();
    if (row === undefined) throw new Error('review insert returned no row');
    return row;
  }

  /** Makes the order's hidden reviews visible at `at`; returns the reviews it revealed. */
  async reveal(tx: Tx, orderId: string, at: Date): Promise<ReviewRow[]> {
    return tx
      .update(reviews)
      .set({ visibleAt: at })
      .where(and(eq(reviews.orderId, orderId), isNull(reviews.visibleAt)))
      .returning();
  }

  /** One review with its reviewer. */
  async findRecord(executor: Executor, id: string): Promise<ReviewRecord | undefined> {
    const [row] = await this.records(executor).where(eq(reviews.id, id));
    return row;
  }

  /** Every review of these orders (hidden ones too: the caller decides who sees what). */
  async recordsOfOrders(orderIds: readonly string[]): Promise<ReviewRecord[]> {
    if (orderIds.length === 0) return [];
    return this.records(this.database.primary).where(
      inArray(reviews.orderId, [...new Set(orderIds)]),
    );
  }

  /**
   * One page of the visible reviews a user received, newest first (by `visible_at`, then id),
   * after the keyset position. Uses the partial index `reviews_reviewee_visible_idx`.
   */
  async pageReceived(
    revieweeId: string,
    after: TimeKeyset | null,
    limit: number,
  ): Promise<TimedReviewRecord[]> {
    const conditions = [
      eq(reviews.revieweeId, revieweeId),
      isNotNull(reviews.visibleAt),
      sql`${reviews.visibleAt} <= now()`,
      // Step 19: reviews hidden by a moderator are left out (and out of the Trust Score).
      isNull(reviews.hiddenAt),
      after === null ? undefined : afterKeyset(reviews.visibleAt, reviews.id, after),
    ].filter((condition) => condition !== undefined);
    const rows = await this.database.primary
      .select({
        review: reviews,
        reviewerStatus: users.status,
        reviewerName: profiles.displayName,
        reviewerAvatar: media,
        visibleAtExact: exactTimestamp(reviews.visibleAt),
      })
      .from(reviews)
      .innerJoin(users, eq(users.id, reviews.reviewerId))
      .leftJoin(profiles, eq(profiles.userId, reviews.reviewerId))
      .leftJoin(media, eq(media.id, profiles.avatarMediaId))
      .where(and(...conditions))
      .orderBy(desc(reviews.visibleAt), desc(reviews.id))
      .limit(limit);
    return rows.map(({ visibleAtExact, ...record }) => ({ record, visibleAtExact }));
  }

  /** The account status of a user (undefined: no such user). */
  async userStatus(userId: string): Promise<AccountStatus | undefined> {
    const [row] = await this.database.primary
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, userId));
    return row?.status;
  }

  private records(executor: Executor) {
    return executor
      .select({
        review: reviews,
        reviewerStatus: users.status,
        reviewerName: profiles.displayName,
        reviewerAvatar: media,
      })
      .from(reviews)
      .innerJoin(users, eq(users.id, reviews.reviewerId))
      .leftJoin(profiles, eq(profiles.userId, reviews.reviewerId))
      .leftJoin(media, eq(media.id, profiles.avatarMediaId))
      .$dynamic();
  }
}
