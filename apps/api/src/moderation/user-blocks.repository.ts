import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  type Database,
  desc,
  eq,
  media,
  type Media,
  or,
  profiles,
  sql,
  type Tx,
  userBlocks,
  users,
} from '@bholtav/db';
import type { AccountStatus } from '@bholtav/shared-types';
import { afterKeyset, exactTimestamp, type TimeKeyset } from '../common/keyset.js';
import { DATABASE } from '../database/database.module.js';

type Executor = Database['primary'] | Tx;

/** A user the caller blocked, with what the list shows of them (public profile fields only). */
export interface BlockedUserRecord {
  readonly blockedId: string;
  readonly createdAt: Date;
  readonly createdAtExact: string;
  readonly status: AccountStatus;
  readonly displayName: string | null;
  readonly avatar: Media | null;
}

/** Who blocked whom (Step 19). */
@Injectable()
export class UserBlocksRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  /** The account status of a user, or undefined when there is no such user. */
  async userStatus(executor: Executor, userId: string): Promise<AccountStatus | undefined> {
    const [row] = await executor
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, userId));
    return row?.status;
  }

  /** Adds the block; false when it existed already. */
  async insert(tx: Tx, blockerId: string, blockedId: string): Promise<boolean> {
    const rows = await tx
      .insert(userBlocks)
      .values({ blockerId, blockedId })
      .onConflictDoNothing()
      .returning({ blockerId: userBlocks.blockerId });
    return rows.length > 0;
  }

  /** Removes the block; false when there was none. */
  async delete(blockerId: string, blockedId: string): Promise<boolean> {
    const rows = await this.database.primary
      .delete(userBlocks)
      .where(and(eq(userBlocks.blockerId, blockerId), eq(userBlocks.blockedId, blockedId)))
      .returning({ blockerId: userBlocks.blockerId });
    return rows.length > 0;
  }

  async countOf(tx: Tx, blockerId: string): Promise<number> {
    const [row] = await tx
      .select({ value: count() })
      .from(userBlocks)
      .where(eq(userBlocks.blockerId, blockerId));
    return row?.value ?? 0;
  }

  async exists(executor: Executor, blockerId: string, blockedId: string): Promise<boolean> {
    const [row] = await executor
      .select({ blockerId: userBlocks.blockerId })
      .from(userBlocks)
      .where(and(eq(userBlocks.blockerId, blockerId), eq(userBlocks.blockedId, blockedId)));
    return row !== undefined;
  }

  /** Whether either user blocked the other (primary key and `user_blocks_blocked_id_idx`). */
  async blockedEitherWay(executor: Executor, a: string, b: string): Promise<boolean> {
    const [row] = await executor
      .select({ blockerId: userBlocks.blockerId })
      .from(userBlocks)
      .where(
        or(
          and(eq(userBlocks.blockerId, a), eq(userBlocks.blockedId, b)),
          and(eq(userBlocks.blockerId, b), eq(userBlocks.blockedId, a)),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  /**
   * Whether both accounts are still active (not suspended, banned or deleted). A seller must not
   * reserve an item for, or keep talking to, an account that can no longer sign in.
   */
  async bothActive(executor: Executor, a: string, b: string): Promise<boolean> {
    const [row] = await executor
      .select({ n: count() })
      .from(users)
      .where(and(or(eq(users.id, a), eq(users.id, b)), eq(users.status, 'active')));
    return (row?.n ?? 0) === (a === b ? 1 : 2);
  }

  /** Every user the user blocked or was blocked by. */
  async blockSet(userId: string): Promise<string[]> {
    const result = await this.database.primary.execute<{ id: string }>(sql`
      SELECT ${userBlocks.blockedId} AS id FROM ${userBlocks} WHERE ${userBlocks.blockerId} = ${userId}
      UNION
      SELECT ${userBlocks.blockerId} AS id FROM ${userBlocks} WHERE ${userBlocks.blockedId} = ${userId}
    `);
    return result.rows.map((row) => row.id);
  }

  /** One page of the users the caller blocked, newest block first (keyset on created_at, id). */
  async page(
    blockerId: string,
    after: TimeKeyset | null,
    limit: number,
  ): Promise<BlockedUserRecord[]> {
    const conditions = [
      eq(userBlocks.blockerId, blockerId),
      after === null ? undefined : afterKeyset(userBlocks.createdAt, userBlocks.blockedId, after),
    ].filter((condition) => condition !== undefined);
    return this.database.primary
      .select({
        blockedId: userBlocks.blockedId,
        createdAt: userBlocks.createdAt,
        createdAtExact: exactTimestamp(userBlocks.createdAt),
        status: users.status,
        displayName: profiles.displayName,
        avatar: media,
      })
      .from(userBlocks)
      .innerJoin(users, eq(users.id, userBlocks.blockedId))
      .leftJoin(profiles, eq(profiles.userId, userBlocks.blockedId))
      .leftJoin(media, eq(media.id, profiles.avatarMediaId))
      .where(and(...conditions))
      .orderBy(desc(userBlocks.createdAt), desc(userBlocks.blockedId))
      .limit(limit);
  }
}
