import type { OrderStatus } from '@bholtav/shared-types';
import type { Db, Tx } from './client.js';
import { enqueueOutboxEvent } from './outbox.js';

/**
 * Outbox events about orders and payout accounts (Step 17). Written by the API and the worker in
 * the transaction that changes an order (or a seller's payout account); routed by the worker to
 * its `order-events` queue, which sends `order.updated` notifications.
 *
 * Payload: `OrderEventPayload`. Never amounts the other side may not see, payment instrument
 * details, PAN or bank account numbers.
 */
export const OrderOutboxEvent = {
  Created: 'order.created',
  Paid: 'order.paid',
  /** A payment attempt failed (the order stays awaiting_payment until the deadline). */
  PaymentFailed: 'order.payment_failed',
  HandedOver: 'order.handed_over',
  /** One side marked a meet-in-person order completed (the other side has to confirm). */
  MarkedCompleted: 'order.marked_completed',
  Completed: 'order.completed',
  Disputed: 'order.disputed',
  Refunded: 'order.refunded',
  Cancelled: 'order.cancelled',
  /** A seller's payout account changed status (aggregate `payout_account`, payload below). */
  PayoutAccountUpdated: 'payout_account.updated',
} as const;
export type OrderOutboxEventType = (typeof OrderOutboxEvent)[keyof typeof OrderOutboxEvent];

/** Who made the change. */
export type OrderEventActor = 'buyer' | 'seller' | 'system' | 'admin';

/** Payload of every `order.*` event. */
export interface OrderEventPayload {
  readonly orderId: string;
  readonly listingId: string;
  readonly buyerId: string;
  readonly sellerId: string;
  /** The order's status after the change. */
  readonly status: OrderStatus;
  readonly by: OrderEventActor;
}

/** Payload of `payout_account.updated`. */
export interface PayoutAccountEventPayload {
  readonly userId: string;
  /** `PAYOUT_ACCOUNT_STATUSES` value after the change. */
  readonly status: string;
  readonly previousStatus: string | null;
}

/** Records an order event in the outbox (call it inside the transaction of the change). */
export function enqueueOrderEvent(
  db: Db | Tx,
  eventType: Exclude<OrderOutboxEventType, typeof OrderOutboxEvent.PayoutAccountUpdated>,
  payload: OrderEventPayload,
): Promise<string> {
  return enqueueOutboxEvent(db, {
    aggregateType: 'order',
    aggregateId: payload.orderId,
    eventType,
    payload: { ...payload },
  });
}

/** Records a payout account change in the outbox. */
export function enqueuePayoutAccountEvent(
  db: Db | Tx,
  payload: PayoutAccountEventPayload,
): Promise<string> {
  return enqueueOutboxEvent(db, {
    aggregateType: 'payout_account',
    aggregateId: payload.userId,
    eventType: OrderOutboxEvent.PayoutAccountUpdated,
    payload: { ...payload },
  });
}
