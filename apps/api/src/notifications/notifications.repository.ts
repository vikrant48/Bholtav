import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  type Database,
  desc,
  eq,
  inArray,
  isNull,
  type Notification as NotificationRow,
  notifications,
  type SQL,
  sql,
  type Tx,
} from '@bholtav/db';
import { NOTIFICATION_RETENTION_DAYS } from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';
import { afterKeyset, exactTimestamp, type TimeKeyset } from '../common/keyset.js';
import { MAX_UNREAD_COUNT } from './notifications.constants.js';

/** One alert with its exact creation time (for the cursor). */
export interface NotificationRecord {
  readonly row: NotificationRow;
  readonly createdAtExact: string;
}

/**
 * Only alerts inside the retention window: they are the only ones listed, and the condition lets
 * PostgreSQL skip older monthly partitions.
 */
const withinRetention: SQL = sql`${notifications.createdAt} >= now() - make_interval(days => ${NOTIFICATION_RETENTION_DAYS})`;

/**
 * In-app alerts (Step 13; table partitioned by month). The API only reads them and marks them
 * read; the worker writes them. Every query is scoped to one user.
 */
@Injectable()
export class NotificationsRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /**
   * The user's alerts, newest first, after the keyset position. From the primary: the list is
   * read right after marking alerts read, and a lagging replica would show them unread again.
   */
  async page(
    userId: string,
    after: TimeKeyset | null,
    limit: number,
  ): Promise<NotificationRecord[]> {
    const conditions = [
      eq(notifications.userId, userId),
      withinRetention,
      after === null ? undefined : afterKeyset(notifications.createdAt, notifications.id, after),
    ].filter((condition) => condition !== undefined);
    return this.database.primary
      .select({ row: notifications, createdAtExact: exactTimestamp(notifications.createdAt) })
      .from(notifications)
      .where(and(...conditions))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(limit);
  }

  /** Unread alerts, counted up to MAX_UNREAD_COUNT. */
  async unreadCount(userId: string): Promise<number> {
    const unread = this.database.primary
      .select({ one: sql`1` })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt), withinRetention))
      .limit(MAX_UNREAD_COUNT)
      .as('unread');
    const [row] = await this.database.primary.select({ value: count() }).from(unread);
    return row?.value ?? 0;
  }

  /** Marks these alerts of the user read (all of them when `ids` is undefined). */
  async markRead(userId: string, ids: readonly string[] | undefined): Promise<void> {
    await this.database.primary
      .update(notifications)
      .set({ readAt: sql`now()` })
      .where(
        and(
          eq(notifications.userId, userId),
          isNull(notifications.readAt),
          withinRetention,
          ids === undefined ? undefined : inArray(notifications.id, [...ids]),
        ),
      );
  }

  /** Account deletion. TODO(DPDP export): include the user's alerts in the data export. */
  async deleteAllOf(tx: Tx, userId: string): Promise<void> {
    await tx.delete(notifications).where(eq(notifications.userId, userId));
  }
}
