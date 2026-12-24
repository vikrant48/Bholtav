import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  auditLogs,
  type Database,
  desc,
  eq,
  type Listing,
  listings,
  media,
  type Media,
  or,
  profiles,
  reservations,
  sellerPayoutAccounts,
  sql,
  type SQL,
  type Tx,
  type User,
  users,
} from '@bholtav/db';
import type { AccountStatus, UserRole } from '@bholtav/shared-types';
import type { AdminUsersQuery } from '@bholtav/validation';
import { afterKeyset, exactTimestamp, type TimeKeyset } from '../../common/keyset.js';
import { DATABASE } from '../../database/database.module.js';

type Executor = Database['primary'] | Tx;

/** A user row of the admin search (with the profile's name and avatar). */
export interface AdminUserRecord {
  readonly id: string;
  readonly displayName: string | null;
  readonly avatar: Media | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly role: UserRole;
  readonly status: AccountStatus;
  readonly createdAt: Date;
  readonly createdAtExact: string;
  readonly suspendedUntil: Date | null;
}

export interface AdminUserCounts {
  readonly listings: Record<string, number>;
  readonly ordersAsBuyer: number;
  readonly ordersAsSeller: number;
  readonly openOrders: number;
  readonly reportsAgainstOpen: number;
  readonly reportsAgainstUpheld: number;
  readonly blockedBy: number;
  readonly blocking: number;
}

/** `LIKE` pattern of a prefix (wildcards in the text matched literally). */
function prefixPattern(text: string): string {
  return `${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHONE = /^\+?[0-9][0-9 -]{2,18}[0-9]$/;

/**
 * What `q` matches (user decision): a user ID (exact), an email (its beginning, case-insensitive),
 * a phone number (exact with `+`, or its last digits: at least 4) or the beginning of a display
 * name. Each form uses its own index (migration 0019).
 */
export function userSearchCondition(q: string): SQL {
  if (UUID.test(q)) return eq(users.id, q.toLowerCase());
  if (q.includes('@')) {
    return sql`lower(${users.email}::text) LIKE ${prefixPattern(q.toLowerCase())}`;
  }
  if (PHONE.test(q)) {
    const digits = q.replace(/[^0-9]/g, '');
    if (q.startsWith('+')) return eq(users.phone, `+${digits}`);
    if (digits.length >= 4) {
      const reversed = digits.split('').reverse().join(''); // ASCII digits only
      return sql`reverse(${users.phone}) LIKE ${prefixPattern(reversed)}`;
    }
  }
  return sql`lower(${profiles.displayName}) LIKE ${prefixPattern(q.toLowerCase())}`;
}

/** Users for the admin panel (Step 20): search, detail, and the rows a ban changes. */
@Injectable()
export class AdminUsersRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  /** Newest accounts first (keyset on created_at, id). */
  async search(
    query: AdminUsersQuery,
    after: TimeKeyset | null,
    limit: number,
  ): Promise<AdminUserRecord[]> {
    const conditions: SQL[] = [];
    if (query.q !== undefined) conditions.push(userSearchCondition(query.q));
    if (query.status !== undefined) conditions.push(eq(users.status, query.status));
    if (query.role !== undefined) conditions.push(eq(users.role, query.role));
    if (after !== null) conditions.push(afterKeyset(users.createdAt, users.id, after));
    return this.database.replica
      .select(this.recordColumns())
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .leftJoin(media, eq(media.id, profiles.avatarMediaId))
      .where(conditions.length === 0 ? undefined : and(...conditions))
      .orderBy(desc(users.createdAt), desc(users.id))
      .limit(limit);
  }

  async findUser(executor: Executor, userId: string): Promise<User | undefined> {
    const [row] = await executor.select().from(users).where(eq(users.id, userId));
    return row;
  }

  async lockUser(tx: Tx, userId: string): Promise<User | undefined> {
    const [row] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    return row;
  }

  async record(userId: string): Promise<AdminUserRecord | undefined> {
    const [row] = await this.database.primary
      .select(this.recordColumns())
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .leftJoin(media, eq(media.id, profiles.avatarMediaId))
      .where(eq(users.id, userId));
    return row;
  }

  async payoutStatus(userId: string): Promise<string | null> {
    const [row] = await this.database.primary
      .select({ status: sellerPayoutAccounts.status })
      .from(sellerPayoutAccounts)
      .where(eq(sellerPayoutAccounts.userId, userId));
    return row?.status ?? null;
  }

  async counts(userId: string): Promise<AdminUserCounts> {
    const result = await this.database.primary.execute<{
      listings: Record<string, number> | null;
      orders_as_buyer: number;
      orders_as_seller: number;
      open_orders: number;
      reports_open: number;
      reports_upheld: number;
      blocked_by: number;
      blocking: number;
    }>(sql`
      SELECT
        (SELECT jsonb_object_agg(status, n) FROM (
           SELECT status, count(*)::int AS n FROM listings WHERE seller_id = ${userId} GROUP BY status
         ) s) AS listings,
        (SELECT count(*)::int FROM orders WHERE buyer_id = ${userId}) AS orders_as_buyer,
        (SELECT count(*)::int FROM orders WHERE seller_id = ${userId}) AS orders_as_seller,
        (SELECT count(*)::int FROM orders
          WHERE (buyer_id = ${userId} OR seller_id = ${userId})
            AND status IN ('awaiting_meetup', 'awaiting_payment', 'paid', 'disputed')) AS open_orders,
        (SELECT count(*)::int FROM reports
          WHERE reported_user_id = ${userId} AND status = 'open') AS reports_open,
        (SELECT count(*)::int FROM reports
          WHERE reported_user_id = ${userId} AND status = 'upheld') AS reports_upheld,
        (SELECT count(*)::int FROM user_blocks WHERE blocked_id = ${userId}) AS blocked_by,
        (SELECT count(*)::int FROM user_blocks WHERE blocker_id = ${userId}) AS blocking
    `);
    const row = result.rows[0];
    return {
      listings: row?.listings ?? {},
      ordersAsBuyer: row?.orders_as_buyer ?? 0,
      ordersAsSeller: row?.orders_as_seller ?? 0,
      openOrders: row?.open_orders ?? 0,
      reportsAgainstOpen: row?.reports_open ?? 0,
      reportsAgainstUpheld: row?.reports_upheld ?? 0,
      blockedBy: row?.blocked_by ?? 0,
      blocking: row?.blocking ?? 0,
    };
  }

  /** The newest audit entries where the user is the actor or the subject. */
  async recentAudit(userId: string, limit: number) {
    return this.database.primary
      .select()
      .from(auditLogs)
      .where(
        or(
          eq(auditLogs.actorUserId, userId),
          and(eq(auditLogs.entityType, 'user'), eq(auditLogs.entityId, userId)),
        ),
      )
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(limit);
  }

  // ---- Ban -------------------------------------------------------------------------------------

  async ban(tx: Tx, userId: string, reason: string, at: Date): Promise<void> {
    await tx
      .update(users)
      .set({
        status: 'banned',
        bannedAt: at,
        banReason: reason,
        // A suspension ends with the ban (its details only exist while suspended).
        suspendedAt: null,
        suspendedUntil: null,
        suspensionReason: null,
        updatedAt: sql`now()`,
      })
      .where(eq(users.id, userId));
  }

  async unban(tx: Tx, userId: string): Promise<void> {
    await tx
      .update(users)
      .set({ status: 'active', bannedAt: null, banReason: null, updatedAt: sql`now()` })
      .where(eq(users.id, userId));
  }

  /** The seller's live listings (waiting for review, active, reserved), locked in ID order. */
  async lockLiveListings(tx: Tx, sellerId: string): Promise<Listing[]> {
    return tx
      .select()
      .from(listings)
      .where(
        and(
          eq(listings.sellerId, sellerId),
          sql`${listings.status} IN ('pending_review', 'active', 'reserved')`,
        ),
      )
      .orderBy(listings.id)
      .for('update');
  }

  /** Listings reserved for this user as the buyer (active reservations). */
  async listingsReservedFor(tx: Tx, buyerId: string): Promise<string[]> {
    const rows = await tx
      .select({ listingId: reservations.listingId })
      .from(reservations)
      .where(and(eq(reservations.buyerId, buyerId), eq(reservations.status, 'active')))
      .orderBy(reservations.listingId);
    return rows.map((row) => row.listingId);
  }

  async lockListing(tx: Tx, listingId: string): Promise<Listing | undefined> {
    const [row] = await tx.select().from(listings).where(eq(listings.id, listingId)).for('update');
    return row;
  }

  async setListingActive(tx: Tx, listingId: string): Promise<Listing> {
    const [row] = await tx
      .update(listings)
      .set({ status: 'active', updatedAt: sql`now()` })
      .where(eq(listings.id, listingId))
      .returning();
    if (row === undefined) throw new Error(`listing ${listingId} vanished`);
    return row;
  }

  private recordColumns() {
    return {
      id: users.id,
      displayName: profiles.displayName,
      avatar: media,
      email: users.email,
      phone: users.phone,
      role: users.role,
      status: users.status,
      createdAt: users.createdAt,
      createdAtExact: exactTimestamp(users.createdAt),
      suspendedUntil: users.suspendedUntil,
    };
  }
}
