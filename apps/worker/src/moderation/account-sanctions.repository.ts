import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  auditLogs,
  type Database,
  eq,
  gt,
  inArray,
  isNotNull,
  type Listing,
  listings,
  lte,
  orders,
  sql,
  type Tx,
  users,
} from '@bholtav/db';
import type { AccountStatus } from '@bholtav/shared-types';
import { OPEN_ORDER_STATUSES } from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';

/** A suspended account whose suspension end has passed. */
export interface DueSuspension {
  readonly id: string;
  readonly suspendedUntil: Date;
}

/** An audit log entry the worker writes (actor `system`: no user, IP or request). */
export interface SystemAuditEntry {
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly metadata: Record<string, unknown>;
}

/** Listing statuses a ban takes down (Step 20, user decision). */
export const BAN_REMOVED_STATUSES = ['pending_review', 'active', 'reserved'] as const;

/** The account rows of suspensions and bans as the worker changes them (Step 20). */
@Injectable()
export class AccountSanctionsRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  /**
   * Locks up to `limit` suspended accounts whose `suspended_until` has passed (database clock),
   * skipping rows another transaction holds (a moderator acting on them right now; the next run
   * sees them again).
   */
  async lockDueSuspensions(tx: Tx, limit: number): Promise<DueSuspension[]> {
    // A raw `sql` column comes back as text; the typed column maps to a Date.
    const rows = await tx
      .select({ id: users.id, suspendedUntil: users.suspendedUntil })
      .from(users)
      .where(
        and(
          eq(users.status, 'suspended'),
          isNotNull(users.suspendedUntil),
          lte(users.suspendedUntil, sql`now()`),
        ),
      )
      .orderBy(asc(users.suspendedUntil), asc(users.id))
      .limit(limit)
      .for('update', { skipLocked: true });
    return rows.flatMap((row) =>
      row.suspendedUntil === null ? [] : [{ id: row.id, suspendedUntil: row.suspendedUntil }],
    );
  }

  /** Lifts a suspension (as the API's unsuspend: the user can sign in again). */
  async liftSuspension(tx: Tx, userId: string): Promise<void> {
    await tx
      .update(users)
      .set({
        status: 'active',
        suspendedAt: null,
        suspensionReason: null,
        suspendedUntil: null,
        updatedAt: sql`now()`,
      })
      .where(eq(users.id, userId));
  }

  /**
   * The account's status, locked FOR SHARE (an admin unbanning meanwhile waits for this
   * transaction). Undefined if the account is gone.
   */
  async shareLockUserStatus(tx: Tx, userId: string): Promise<AccountStatus | undefined> {
    const [row] = await tx
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, userId))
      .for('share');
    return row?.status;
  }

  /**
   * Locks up to `limit` of a seller's listings a ban takes down (pending review, active, reserved),
   * in ID order after `afterId`. Lock order: user → listing (as the API's ban).
   */
  lockLiveListingsOfSeller(
    tx: Tx,
    sellerId: string,
    afterId: string | null,
    limit: number,
  ): Promise<Listing[]> {
    return tx
      .select()
      .from(listings)
      .where(
        and(
          eq(listings.sellerId, sellerId),
          inArray(listings.status, [...BAN_REMOVED_STATUSES]),
          afterId === null ? undefined : gt(listings.id, afterId),
        ),
      )
      .orderBy(asc(listings.id))
      .limit(limit)
      .for('update');
  }

  /** Whether the listing has an open order (money may be held: support resolves it first). */
  async hasOpenOrder(tx: Tx, listingId: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.listingId, listingId), inArray(orders.status, [...OPEN_ORDER_STATUSES])))
      .limit(1);
    return row !== undefined;
  }

  /** → removed, with the category-level reason the seller sees. */
  async removeListing(tx: Tx, listingId: string, reason: string): Promise<Listing> {
    const [row] = await tx
      .update(listings)
      .set({ status: 'removed', rejectionReason: reason })
      .where(eq(listings.id, listingId))
      .returning();
    if (row === undefined) throw new Error(`Listing ${listingId} disappeared while locked`);
    return row;
  }

  /** IDs of a seller's listings the API may have cached (public statuses). */
  async publicListingIds(sellerIds: readonly string[]): Promise<string[]> {
    if (sellerIds.length === 0) return [];
    const rows = await this.database.primary
      .select({ id: listings.id })
      .from(listings)
      .where(
        and(
          inArray(listings.sellerId, [...sellerIds]),
          inArray(listings.status, ['active', 'reserved', 'sold']),
        ),
      );
    return rows.map((row) => row.id);
  }

  /** Writes a `system` audit log entry in the transaction of the change. */
  async audit(tx: Tx, entry: SystemAuditEntry): Promise<void> {
    await tx.insert(auditLogs).values({
      actorType: 'system',
      actorUserId: null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      metadata: entry.metadata,
    });
  }
}
