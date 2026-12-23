import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  type Database,
  eq,
  inArray,
  listings,
  type NewOrderRow,
  type NewPaymentEvent,
  type OrderRow,
  orders,
  paymentEvents,
  sellerPayoutAccounts,
  sql,
  type Tx,
} from '@bholtav/db';
import type { PaymentEventKind } from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';

/** The timers of the `order-timers` job, each scanned through its own partial index. */
export const ORDER_TIMERS = [
  'payment_deadline',
  'meetup_auto_complete',
  'meetup_deadline',
  'escrow_release',
  'handover_deadline',
] as const;
export type OrderTimer = (typeof ORDER_TIMERS)[number];

/** An order due for a timer, and where the sweep continues. */
export interface DueOrder {
  readonly id: string;
  readonly listingId: string;
  readonly reservationId: string;
  readonly dueAt: Date;
}

/** Failed provider attempts of one kind for an order (retry backoff). */
export interface ProviderFailures {
  readonly count: number;
  readonly lastAt: Date | null;
}

interface LockOptions {
  readonly skipLocked: boolean;
}

/** Column and condition of each timer (the same conditions as the partial indexes). */
const TIMER_SQL = {
  payment_deadline: {
    column: sql.raw('payment_deadline_at'),
    where: sql.raw(`status = 'awaiting_payment'`),
  },
  meetup_auto_complete: {
    column: sql.raw('auto_complete_at'),
    where: sql.raw(`status = 'awaiting_meetup' AND auto_complete_at IS NOT NULL`),
  },
  meetup_deadline: {
    column: sql.raw('meetup_deadline_at'),
    // Only orders nobody marked: a mark starts the auto-complete instead.
    where: sql.raw(
      `status = 'awaiting_meetup' AND seller_marked_completed_at IS NULL AND buyer_marked_completed_at IS NULL`,
    ),
  },
  escrow_release: {
    column: sql.raw('release_at'),
    where: sql.raw(`status = 'paid' AND release_at IS NOT NULL`),
  },
  handover_deadline: {
    column: sql.raw('handover_deadline_at'),
    where: sql.raw(`status = 'paid' AND handed_over_at IS NULL AND buyer_confirmed_at IS NULL`),
  },
} as const satisfies Record<OrderTimer, unknown>;

const OPEN_ORDER_STATUSES = ['awaiting_meetup', 'awaiting_payment', 'paid', 'disputed'] as const;

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/**
 * Order rows for the worker (Step 17): timers and payment events. On the primary: every job writes.
 *
 * Lock order, the same as the API and the offers jobs: (1) listing, (2) negotiation, (3)
 * reservation, (4) order. Conversations are locked last, when a system message is written.
 */
@Injectable()
export class OrdersRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  /**
   * Orders whose `timer` has passed, by due time after `after` (keyset paging: rows skipped because
   * they were busy are retried on the next run). Not locked.
   */
  async dueOrders(
    timer: OrderTimer,
    after: { readonly dueAt: Date; readonly id: string } | null,
    limit: number,
  ): Promise<DueOrder[]> {
    const { column, where } = TIMER_SQL[timer];
    const result = await this.database.primary.execute<{
      id: string;
      listingId: string;
      reservationId: string;
      dueAt: Date | string;
    }>(sql`
      SELECT id, listing_id AS "listingId", reservation_id AS "reservationId", ${column} AS "dueAt"
      FROM orders
      WHERE ${where}
        AND ${column} <= now()
        ${after === null ? sql`` : sql`AND (${column}, id) > (${after.dueAt.toISOString()}::timestamptz, ${after.id}::uuid)`}
      ORDER BY ${column}, id
      LIMIT ${limit}`);
    return result.rows.map((row) => ({ ...row, dueAt: toDate(row.dueAt) }));
  }

  /** (4) Locks one order. Undefined when missing (or busy, with `skipLocked`). */
  async lockOrder(tx: Tx, id: string, options: LockOptions): Promise<OrderRow | undefined> {
    const [row] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, id))
      .for('update', options.skipLocked ? { skipLocked: true } : {});
    return row;
  }

  /** (4) Locks the open order of a reservation, if any (at most one: one order per reservation). */
  async lockOpenOrderOfReservation(tx: Tx, reservationId: string): Promise<OrderRow | undefined> {
    const [row] = await tx
      .select()
      .from(orders)
      .where(
        and(eq(orders.reservationId, reservationId), inArray(orders.status, OPEN_ORDER_STATUSES)),
      )
      .for('update');
    return row;
  }

  /** Writes an order (locked by the caller). The trigger refuses transitions it does not allow. */
  async updateOrder(
    tx: Tx,
    id: string,
    values: Partial<Omit<NewOrderRow, 'id' | 'createdAt'>>,
  ): Promise<OrderRow> {
    const [row] = await tx.update(orders).set(values).where(eq(orders.id, id)).returning();
    if (row === undefined) throw new Error(`Order ${id} disappeared`);
    return row;
  }

  /** Appends a payment event (sanitised details only). */
  async insertPaymentEvent(tx: Tx, event: NewPaymentEvent): Promise<void> {
    await tx.insert(paymentEvents).values(event);
  }

  /** How often (and when last) an order's provider call of this kind failed. */
  async providerFailures(
    tx: Tx,
    orderId: string,
    kind: PaymentEventKind,
  ): Promise<ProviderFailures> {
    const result = await tx.execute<{ count: number | string; lastAt: Date | string | null }>(sql`
      SELECT count(*) AS count, max(created_at) AS "lastAt"
      FROM payment_events
      WHERE order_id = ${orderId}::uuid AND kind = ${kind}`);
    const row = result.rows[0];
    return {
      count: Number(row?.count ?? 0),
      lastAt: row?.lastAt === null || row?.lastAt === undefined ? null : toDate(row.lastAt),
    };
  }

  /**
   * A reserved (or still active) listing, locked by the caller, is sold. False when it was not in
   * one of those statuses (already sold, removed…).
   */
  async markListingSold(tx: Tx, listingId: string, now: Date): Promise<boolean> {
    const rows = await tx
      .update(listings)
      .set({ status: 'sold', soldAt: now })
      .where(and(eq(listings.id, listingId), inArray(listings.status, ['reserved', 'active'])))
      .returning({ id: listings.id });
    return rows.length > 0;
  }

  /** The seller's Route linked account (the recipient of the order's transfer). */
  async sellerLinkedAccount(tx: Tx, sellerId: string): Promise<string | null> {
    const [row] = await tx
      .select({ accountId: sellerPayoutAccounts.razorpayAccountId })
      .from(sellerPayoutAccounts)
      .where(eq(sellerPayoutAccounts.userId, sellerId));
    return row?.accountId ?? null;
  }
}
