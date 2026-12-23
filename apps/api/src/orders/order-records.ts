import {
  and,
  type Db,
  enqueueOrderEvent,
  eq,
  inArray,
  type OrderEventActor,
  OrderOutboxEvent,
  type OrderRow,
  orders,
  or,
  type Tx,
} from '@bholtav/db';
import { OPEN_ORDER_STATUSES, type OrderCancelReason } from '@bholtav/validation';

/*
 * Order rows other modules need inside their own transactions (Step 17): the offers service
 * (cancelling a reservation cancels its open order), the listings service (marking a listing sold
 * by hand is refused while an order is open) and account deletion (refused while orders are open).
 * Plain functions over the caller's transaction, so those modules do not depend on OrdersModule.
 */

/** The listing's open order (at most one: partial unique index), unlocked. */
export async function findOpenOrderOfListing(
  executor: Db | Tx,
  listingId: string,
): Promise<OrderRow | undefined> {
  const [row] = await executor
    .select()
    .from(orders)
    .where(and(eq(orders.listingId, listingId), inArray(orders.status, [...OPEN_ORDER_STATUSES])));
  return row;
}

/**
 * The open order made from this reservation, locked (`FOR UPDATE`). Callers lock the listing and
 * the reservation first (lock order listing → negotiation → reservation → order).
 */
export async function lockOpenOrderOfReservation(
  tx: Tx,
  reservationId: string,
): Promise<OrderRow | undefined> {
  const [row] = await tx
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.reservationId, reservationId),
        inArray(orders.status, [...OPEN_ORDER_STATUSES]),
      ),
    )
    .for('update');
  return row;
}

/** Whether the user is the buyer or the seller of an open order (account deletion is refused). */
export async function hasOpenOrders(executor: Db | Tx, userId: string): Promise<boolean> {
  const [row] = await executor
    .select({ id: orders.id })
    .from(orders)
    .where(
      and(
        or(eq(orders.buyerId, userId), eq(orders.sellerId, userId)),
        inArray(orders.status, [...OPEN_ORDER_STATUSES]),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * Cancels an order that has not been paid (meet in person, or Secure Pay awaiting payment) and
 * records `order.cancelled`. The caller locked the order and checked the transition; it also ends
 * the reservation and frees the listing.
 */
export async function cancelUnpaidOrder(
  tx: Tx,
  order: OrderRow,
  input: { readonly now: Date; readonly reason: OrderCancelReason; readonly by: OrderEventActor },
): Promise<OrderRow> {
  const [row] = await tx
    .update(orders)
    .set({
      status: 'cancelled',
      cancelledAt: input.now,
      cancelReason: input.reason,
      autoCompleteAt: null,
    })
    .where(eq(orders.id, order.id))
    .returning();
  if (row === undefined) throw new Error('order vanished');
  await enqueueOrderEvent(tx, OrderOutboxEvent.Cancelled, {
    orderId: row.id,
    listingId: row.listingId,
    buyerId: row.buyerId,
    sellerId: row.sellerId,
    status: row.status,
    by: input.by,
  });
  return row;
}
