import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OrderRow, Tx } from '@bholtav/db';
import { type PaymentGateway, RazorpayError, sanitizeRazorpayPayload } from '@bholtav/payments';
import type { OrderSettings, OrderTransition, PaymentEventKind } from '@bholtav/validation';
import { ENV, type Env } from '../config/env.js';
import { ListingCache } from '../listings/listing-cache.js';
import { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';
import { EMPTY_BROADCAST, OfferNotifier } from '../offers/offer-notifier.service.js';
import { OffersRepository } from '../offers/offers.repository.js';
import {
  type OrderChange,
  OrderLifecycleService,
  type OrderLocks,
} from './order-lifecycle.service.js';
import { retryDue, timerTransition } from './order-timers.js';
import { PAYMENT_GATEWAY } from './payment-gateway.provider.js';
import {
  type DueOrder,
  ORDER_TIMERS,
  type OrderTimer,
  OrdersRepository,
} from './orders.repository.js';

/** Batches of due orders read per timer and run (the next run, a minute later, continues). */
const MAX_BATCHES_PER_RUN = 20;

/** What one timer attempt did. */
export type TimerOutcome =
  /** The order changed. */
  | 'done'
  /** Busy (locked), changed meanwhile, or nothing to do any more. */
  | 'skipped'
  /** The Razorpay call failed; logged in payment_events and retried later with backoff. */
  | 'failed';

/** Result of one run, per timer. */
export type OrderTimersResult = Record<
  OrderTimer,
  { done: number; skipped: number; failed: number }
>;

/** A transaction's result: the change to broadcast, or why nothing changed. */
type Attempt =
  | { readonly outcome: 'done'; readonly change: OrderChange }
  | { readonly outcome: 'skipped' | 'failed' };

const SKIPPED: Attempt = { outcome: 'skipped' };
const FAILED: Attempt = { outcome: 'failed' };

function errorDetails(error: unknown): { code: string; retryable: boolean; description: string } {
  if (error instanceof RazorpayError) {
    return { code: error.code, retryable: error.retryable, description: error.description };
  }
  return {
    code: 'INTERNAL_ERROR',
    retryable: true,
    description: error instanceof Error ? error.message : String(error),
  };
}

/**
 * The order deadlines (Step 17, user decisions), every minute:
 *
 * - `payment_deadline`: Secure Pay not paid by the end of the reservation → cancelled
 *   (`payment_timeout`), reservation expired, listing active again, backup buyers told;
 * - `meetup_auto_complete`: one side marked a meetup completed and the other did not answer within
 *   `meetup_confirm_hours` → completed, listing sold;
 * - `meetup_deadline`: nobody marked a meetup within `meetup_days` → cancelled (`meetup_timeout`),
 *   listing active again, backup buyers told;
 * - `escrow_release`: the release time passed (handed over + `escrow_auto_release_hours`, or the
 *   buyer confirmed and the API's release failed) without a dispute → the held Route transfer is
 *   released → completed;
 * - `handover_deadline`: paid but never handed over within `handover_days` → full refund
 *   (including the buyer protection fee, transfers reversed) → refunded.
 *
 * Each order is handled in its own short transaction with the API's lock order (listing →
 * reservation → order) and `SKIP LOCKED`; the state machine decides again under the locks with the
 * database clock. Razorpay calls are made with the order locked, so the API cannot change it
 * meanwhile; a failed call is logged (`transfer_failed` / `refund_failed`) and retried with
 * backoff (1, 2, 4 … 60 minutes). Running the job twice changes nothing more.
 */
@Injectable()
export class OrderTimersService {
  private readonly logger = new Logger('OrderTimers');

  constructor(
    private readonly orders: OrdersRepository,
    private readonly offers: OffersRepository,
    private readonly lifecycle: OrderLifecycleService,
    private readonly settings: MarketplaceSettingsService,
    private readonly notifier: OfferNotifier,
    private readonly cache: ListingCache,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway | null,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** One run of every timer. */
  async run(): Promise<OrderTimersResult> {
    const result = {} as OrderTimersResult;
    for (const timer of ORDER_TIMERS) {
      result[timer] = await this.sweep(timer);
      const { done, failed } = result[timer];
      if (done > 0 || failed > 0) {
        this.logger.log(`${timer}: ${String(done)} done, ${String(failed)} failed`);
      }
    }
    return result;
  }

  /** One order and timer. Public for tests. */
  async handle(timer: OrderTimer, due: DueOrder): Promise<TimerOutcome> {
    if ((timer === 'escrow_release' || timer === 'handover_deadline') && this.gateway === null) {
      // Paid orders only exist with Razorpay configured; never lose them, retry once it is.
      this.logger.error(`Order ${due.id}: ${timer} due but Razorpay is not configured`);
      return 'failed';
    }
    const settings = await this.settings.orders();
    const attempt = await this.orders.primary.transaction(async (tx): Promise<Attempt> => {
      const now = await this.offers.now(tx);
      const locks = await this.lock(tx, due);
      if (locks === undefined) return SKIPPED;
      const result = timerTransition(timer, locks.order, now, settings);
      if (!result.ok) return SKIPPED;
      const { transition } = result;
      switch (timer) {
        case 'payment_deadline':
        case 'meetup_deadline':
          return done(await this.lifecycle.cancelWithReservation(tx, locks, transition, now));
        case 'meetup_auto_complete':
          return done(await this.lifecycle.completeMeetup(tx, locks, transition, now));
        case 'escrow_release':
          return this.release(tx, locks, transition, now);
        case 'handover_deadline':
          return this.refund(tx, locks, transition, now, settings);
      }
    });
    if (attempt.outcome !== 'done') return attempt.outcome;
    const { change } = attempt;
    if (change.relisted || change.sold) await this.cache.invalidate([change.order.listingId]);
    this.notifier.send(change.broadcast);
    return 'done';
  }

  /** Locks listing → reservation → order, skipping rows another transaction holds. */
  private async lock(tx: Tx, due: DueOrder): Promise<OrderLocks | undefined> {
    const listing = await this.offers.lockListing(tx, due.listingId, { skipLocked: true });
    if (listing === undefined) return undefined;
    const reservation = await this.offers.lockReservation(tx, due.reservationId, {
      skipLocked: true,
    });
    if (reservation === undefined) return undefined;
    const order = await this.orders.lockOrder(tx, due.id, { skipLocked: true });
    if (order === undefined) return undefined;
    return { listing, reservation, order };
  }

  /**
   * Releases the held Route transfer to the seller, then completes the order. The transfer ID is
   * stored by the `transfer.processed` webhook; if it is not known yet it is read from the payment.
   */
  private async release(
    tx: Tx,
    locks: OrderLocks,
    transition: OrderTransition,
    now: Date,
  ): Promise<Attempt> {
    const gateway = this.requireGateway();
    const order = locks.order;
    const paymentId = requirePaymentId(order);
    if (!retryDue(await this.orders.providerFailures(tx, order.id, 'transfer_failed'), now)) {
      return SKIPPED;
    }
    let transferId = order.razorpayTransferId;
    try {
      if (transferId === null) {
        const transfers = await gateway.fetchPaymentTransfers(paymentId);
        const account = await this.orders.sellerLinkedAccount(tx, order.sellerId);
        const transfer =
          transfers.find((candidate) => account !== null && candidate.recipient === account) ??
          (transfers.length === 1 ? transfers[0] : undefined);
        if (transfer === undefined) {
          throw new RazorpayError({
            statusCode: 404,
            code: 'TRANSFER_NOT_FOUND',
            description: 'The payment has no transfer to the seller yet',
            retryable: true,
          });
        }
        transferId = transfer.id;
      }
      const released = await gateway.releaseTransfer(transferId);
      const completed = await this.lifecycle.apply(tx, order, transition, {
        razorpayTransferId: transferId,
      });
      await this.paymentEvent(tx, completed, 'transfer_released', {
        razorpayTransferId: transferId,
        amountPaise: released.amount,
        status: released.status,
        details: sanitizeRazorpayPayload(released),
      });
      const message = await this.lifecycle.announce(tx, completed, 'completed');
      return done({
        order: completed,
        relisted: false,
        sold: false,
        broadcast: { ...EMPTY_BROADCAST, messages: [message] },
      });
    } catch (error) {
      return this.providerFailed(tx, order, 'transfer_failed', error, {
        razorpayTransferId: transferId,
      });
    }
  }

  /**
   * Never handed over: refunds the payment in full (price + buyer protection fee) and reverses the
   * transfer, then marks the order refunded. The listing stays sold (the seller can relist it).
   */
  private async refund(
    tx: Tx,
    locks: OrderLocks,
    transition: OrderTransition,
    now: Date,
    settings: OrderSettings,
  ): Promise<Attempt> {
    const gateway = this.requireGateway();
    const order = locks.order;
    const paymentId = requirePaymentId(order);
    if (!retryDue(await this.orders.providerFailures(tx, order.id, 'refund_failed'), now)) {
      return SKIPPED;
    }
    try {
      // A refund made by an earlier attempt whose commit failed must not be repeated.
      const payment = await gateway.fetchPayment(paymentId);
      const alreadyRefunded = (payment.amount_refunded ?? 0) >= payment.amount;
      const refund = alreadyRefunded
        ? null
        : await gateway.refundPayment(paymentId, {
            reverseAll: true,
            speed: 'normal',
            receipt: order.id,
            notes: { orderId: order.id, reason: 'handover_timeout' },
          });
      const refunded = await this.lifecycle.apply(tx, order, transition, {
        refundId: refund?.id ?? order.refundId,
        refundStatus: refund?.status ?? (alreadyRefunded ? 'processed' : 'pending'),
      });
      await this.paymentEvent(tx, refunded, 'refund_created', {
        razorpayRefundId: refund?.id ?? null,
        amountPaise: refund?.amount ?? payment.amount_refunded ?? null,
        status: refund?.status ?? payment.refund_status ?? null,
        details: {
          reason: 'handover_timeout',
          handoverDays: settings.handoverDays,
          ...(refund === null
            ? { alreadyRefunded: true }
            : { refund: sanitizeRazorpayPayload(refund) }),
        },
      });
      const message = await this.lifecycle.announce(tx, refunded, 'refunded');
      return done({
        order: refunded,
        relisted: false,
        sold: false,
        broadcast: { ...EMPTY_BROADCAST, messages: [message] },
      });
    } catch (error) {
      return this.providerFailed(tx, order, 'refund_failed', error, {});
    }
  }

  /** Logs a failed Razorpay call (the transaction commits only this row). */
  private async providerFailed(
    tx: Tx,
    order: OrderRow,
    kind: Extract<PaymentEventKind, 'transfer_failed' | 'refund_failed'>,
    error: unknown,
    ids: { razorpayTransferId?: string | null },
  ): Promise<Attempt> {
    const details = errorDetails(error);
    this.logger.error(
      `Order ${order.id}: ${kind} (${details.code}${details.retryable ? ', retryable' : ''}): ${details.description}`,
    );
    await this.paymentEvent(tx, order, kind, {
      ...ids,
      errorCode: details.code.slice(0, 128),
      details: { stage: 'worker', retryable: details.retryable },
    });
    return FAILED;
  }

  private async paymentEvent(
    tx: Tx,
    order: OrderRow,
    kind: PaymentEventKind,
    values: {
      razorpayTransferId?: string | null;
      razorpayRefundId?: string | null;
      amountPaise?: number | null;
      status?: string | null;
      errorCode?: string | null;
      details?: Record<string, unknown>;
    },
  ): Promise<void> {
    await this.orders.insertPaymentEvent(tx, {
      orderId: order.id,
      kind,
      razorpayOrderId: order.razorpayOrderId,
      razorpayPaymentId: order.razorpayPaymentId,
      razorpayTransferId: values.razorpayTransferId ?? null,
      razorpayRefundId: values.razorpayRefundId ?? null,
      amountPaise: values.amountPaise ?? null,
      status: values.status?.slice(0, 64) ?? null,
      errorCode: values.errorCode ?? null,
      details: values.details ?? {},
    });
  }

  private requireGateway(): PaymentGateway {
    if (this.gateway === null) throw new Error('Razorpay is not configured');
    return this.gateway;
  }

  /**
   * Walks the due orders of a timer by due time (keyset), one transaction per order. An order that
   * fails is logged and left for the next run, so one bad row never blocks the others.
   */
  private async sweep(
    timer: OrderTimer,
  ): Promise<{ done: number; skipped: number; failed: number }> {
    const batchSize = this.env.ORDER_TIMER_BATCH_SIZE;
    let after: DueOrder | null = null;
    const counts = { done: 0, skipped: 0, failed: 0 };
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
      const rows = await this.orders.dueOrders(timer, after, batchSize);
      for (const row of rows) {
        try {
          counts[await this.handle(timer, row)] += 1;
        } catch (error) {
          counts.failed += 1;
          this.logger.error(
            `Order ${row.id} (${timer}): ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      if (rows.length < batchSize) break;
      after = rows.at(-1) ?? null;
    }
    return counts;
  }
}

function done(change: OrderChange): Attempt {
  return { outcome: 'done', change };
}

function requirePaymentId(order: OrderRow): string {
  // The orders_paid_check constraint guarantees it for paid orders.
  if (order.razorpayPaymentId === null) throw new Error(`Paid order ${order.id} has no payment`);
  return order.razorpayPaymentId;
}
