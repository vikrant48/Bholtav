import { Inject, Injectable } from '@nestjs/common';
import { OrderOutboxEvent, type OrderRow, type Tx } from '@bholtav/db';
import {
  type PaymentGateway,
  type RazorpayPayment,
  type RazorpayRefund,
  type RazorpayTransfer,
  verifyCheckoutSignature,
} from '@bholtav/payments';
import {
  type CheckoutDetails,
  OrderErrorCode,
  orderTransition,
  type VerifyPaymentRequest,
} from '@bholtav/validation';
import { ENV, type Env } from '../config/env.js';
import { PAYMENT_GATEWAY } from '../payments/payments.module.js';
import { CheckoutTokens } from './checkout-tokens.js';
import { type LockedOrder, type OrderEffects, OrderLifecycle } from './order-lifecycle.service.js';
import { OrderIdempotencyScope } from './orders.constants.js';
import { orderError, providerError } from './orders.errors.js';

/** What applying a captured / authorized payment to an order did. */
export type MarkPaidOutcome =
  /** The order is paid now (captured if it was only authorized). */
  | 'paid'
  /** This payment was applied before (verify and webhooks both report it): nothing changed. */
  | 'already_paid'
  /** The order could no longer be paid (cancelled, reservation over, paid by another payment):
   * the payment was refunded in full (or, if only authorized, left uncaptured). */
  | 'late'
  /** Amount or currency differ from the order: refunded (or left uncaptured). */
  | 'mismatch'
  /** The payment is not (or no longer) authorized or captured. */
  | 'not_paid'
  /** No order has this Razorpay order ID. */
  | 'unknown_order';

interface StoredVerifyResponse {
  readonly orderId: string;
  readonly outcome: MarkPaidOutcome;
}

const OUTCOMES: readonly string[] = [
  'paid',
  'already_paid',
  'late',
  'mismatch',
  'not_paid',
  'unknown_order',
];

function isStoredVerify(value: unknown): value is StoredVerifyResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { orderId?: unknown }).orderId === 'string' &&
    OUTCOMES.includes(String((value as { outcome?: unknown }).outcome))
  );
}

/**
 * Money movements of Secure Pay orders (Step 17): applying a payment (the ONE path used by the
 * checkout verification and by webhooks), refunds and escrow releases, plus the public checkout
 * endpoints. Razorpay is called inside the order's transaction, with its rows locked: a failed call
 * rolls the change back (502), so the database never claims a money movement that did not happen.
 */
@Injectable()
export class OrderPaymentsService {
  constructor(
    private readonly lifecycle: OrderLifecycle,
    private readonly tokens: CheckoutTokens,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway | null,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** The gateway, or 503 `payments.unavailable` when Razorpay is not configured. */
  requireGateway(): PaymentGateway {
    if (this.gateway === null) throw orderError(OrderErrorCode.PaymentsUnavailable);
    return this.gateway;
  }

  get configured(): boolean {
    return this.gateway !== null;
  }

  /** A Razorpay call; its failure becomes `payout.provider_error` (502). */
  async call<T>(operation: (gateway: PaymentGateway) => Promise<T>): Promise<T> {
    const gateway = this.requireGateway();
    try {
      return await operation(gateway);
    } catch (error) {
      throw providerError(error);
    }
  }

  // ---- Applying a payment ------------------------------------------------------------------------

  /**
   * Applies a payment Razorpay reports as authorized or captured (checkout verification, or the
   * `payment.authorized` / `payment.captured` / `order.paid` webhooks) to its order. Idempotent:
   * the same payment again is `already_paid`. Locks listing → reservation → order.
   *
   * - Payable (awaiting payment, reservation still active, listing reserved), right amount:
   *   captured if only authorized, then `paid` (hand-over deadline set), listing sold at once
   *   (user decision), `order.paid`, chat notice, `payment_captured`.
   * - Not payable any more (cancelled, reservation ended, paid by another payment): a captured
   *   payment is refunded in full (`late_payment_refunded`); an authorized one is left uncaptured
   *   (Razorpay releases it).
   * - Wrong amount or currency: refunded / left uncaptured (`amount_mismatch`).
   */
  async markPaid(
    tx: Tx,
    effects: OrderEffects,
    input: { readonly payment: RazorpayPayment; readonly razorpayEventId?: string },
  ): Promise<MarkPaidOutcome> {
    const { payment } = input;
    const razorpayOrderId = payment.order_id ?? null;
    if (razorpayOrderId === null) return 'unknown_order';
    const found = await this.lifecycle.orders.findOrderByRazorpayOrderId(tx, razorpayOrderId);
    if (found === undefined) return 'unknown_order';
    const locked = await this.lifecycle.lock(tx, found.id);
    const { order, listing, reservation, now, settings } = locked;
    if (order.razorpayPaymentId === payment.id) return 'already_paid';
    const captured = payment.status === 'captured';
    if (payment.status !== 'authorized' && !captured) return 'not_paid';

    const base = {
      orderId: order.id,
      userId: order.buyerId,
      razorpayEventId: input.razorpayEventId ?? null,
      razorpayOrderId,
      razorpayPaymentId: payment.id,
      amountPaise: payment.amount,
    };

    if (payment.amount !== order.totalPaise || payment.currency !== 'INR') {
      const refund = captured ? await this.refundCaptured(payment.id, order.id) : undefined;
      await this.lifecycle.logPayment(tx, {
        ...base,
        kind: 'amount_mismatch',
        razorpayRefundId: refund?.id ?? null,
        status: refund?.status ?? payment.status,
        details: { expectedPaise: order.totalPaise, currency: payment.currency },
      });
      return 'mismatch';
    }

    const payable =
      order.status === 'awaiting_payment' &&
      reservation?.status === 'active' &&
      reservation.id === order.reservationId &&
      listing.status === 'reserved';
    if (!payable) {
      const refund = captured ? await this.refundCaptured(payment.id, order.id) : undefined;
      if (refund !== undefined && order.status === 'cancelled' && order.refundId === null) {
        await this.lifecycle.orders.updateOrder(tx, order.id, {
          refundId: refund.id,
          refundStatus: refund.status,
        });
      }
      await this.lifecycle.logPayment(tx, {
        ...base,
        kind: 'late_payment_refunded',
        razorpayRefundId: refund?.id ?? null,
        status: refund?.status ?? 'authorized_not_captured',
        details: { orderStatus: order.status },
      });
      return 'late';
    }

    const transition = orderTransition(order, 'mark_paid', 'system', now, settings);
    if (!transition.ok) throw orderError(transition.code);
    if (!captured) {
      await this.lifecycle.logPayment(tx, {
        ...base,
        kind: 'payment_authorized',
        status: 'authorized',
      });
      const capturedPayment = await this.call((gateway) =>
        gateway.capturePayment(payment.id, order.totalPaise),
      );
      if (capturedPayment.status !== 'captured')
        throw orderError(OrderErrorCode.PayoutProviderError);
    }
    const paid = await this.lifecycle.apply(tx, effects, locked, transition.transition, 'buyer', {
      razorpayPaymentId: payment.id,
    });
    await this.lifecycle.event(tx, OrderOutboxEvent.Paid, paid, 'buyer');
    this.lifecycle.notice(effects, paid, 'order.paid');
    await this.lifecycle.logPayment(tx, {
      ...base,
      kind: 'payment_captured',
      status: 'captured',
      details: { method: payment.method ?? null },
    });
    return 'paid';
  }

  // ---- Refunds and releases ----------------------------------------------------------------------

  /**
   * Full refund of a paid order, including the buyer protection fee, with the Route transfer
   * reversed (escrow back to the platform). Applies `transition` (refunded) and logs
   * `refund_created`. The caller locked the order and checked the transition.
   */
  async refundOrder(
    tx: Tx,
    effects: OrderEffects,
    locked: LockedOrder,
    transition: Parameters<OrderLifecycle['apply']>[3],
    by: 'system' | 'admin',
  ): Promise<OrderRow> {
    const { order } = locked;
    const paymentId = order.razorpayPaymentId;
    if (paymentId === null) throw orderError(OrderErrorCode.InvalidState);
    const refund = await this.refundCaptured(paymentId, order.id);
    const refunded = await this.lifecycle.apply(tx, effects, locked, transition, by, {
      refundId: refund.id,
      refundStatus: refund.status,
    });
    await this.lifecycle.logPayment(tx, {
      orderId: order.id,
      userId: order.buyerId,
      kind: 'refund_created',
      razorpayOrderId: order.razorpayOrderId,
      razorpayPaymentId: paymentId,
      razorpayRefundId: refund.id,
      amountPaise: refund.amount,
      status: refund.status,
      details: { by },
    });
    await this.lifecycle.event(tx, OrderOutboxEvent.Refunded, refunded, by);
    this.lifecycle.notice(effects, refunded, 'order.refunded');
    return refunded;
  }

  /**
   * Releases the held Route transfer of a paid order to the seller (escrow release). Finds the
   * transfer from the payment when its ID is not known yet. Throws `payout.provider_error` when
   * Razorpay fails (callers decide whether to retry later).
   */
  async releaseTransfer(order: OrderRow): Promise<RazorpayTransfer> {
    const paymentId = order.razorpayPaymentId;
    if (paymentId === null) throw orderError(OrderErrorCode.InvalidState);
    let transferId = order.razorpayTransferId;
    if (transferId === null) {
      const transfers = await this.call((gateway) => gateway.fetchPaymentTransfers(paymentId));
      transferId =
        transfers.find((transfer) => transfer.on_hold === true)?.id ?? transfers[0]?.id ?? null;
    }
    if (transferId === null) throw orderError(OrderErrorCode.PayoutProviderError);
    const id = transferId;
    return this.call((gateway) => gateway.releaseTransfer(id));
  }

  private refundCaptured(paymentId: string, orderId: string): Promise<RazorpayRefund> {
    return this.call((gateway) =>
      gateway.refundPayment(paymentId, { reverseAll: true, speed: 'normal', notes: { orderId } }),
    );
  }

  // ---- Public checkout -----------------------------------------------------------------------------

  /** `GET /v1/checkout/{token}`: what the checkout page needs to open Razorpay Checkout. */
  async checkoutDetails(token: string): Promise<CheckoutDetails> {
    const gateway = this.requireGateway();
    const session = await this.tokens.resolve(token);
    if (session === undefined) throw orderError(OrderErrorCode.CheckoutTokenInvalid);
    return this.details(session.orderId, session.buyerId, gateway);
  }

  /**
   * `POST /v1/checkout/{token}/verify`: what Razorpay Checkout handed to the page. The signature
   * is checked with the key secret (never trusted unchecked), the payment is fetched from Razorpay
   * (it must belong to this order), then applied with `markPaid`. Idempotent per key.
   */
  async verify(token: string, input: VerifyPaymentRequest, key: string): Promise<CheckoutDetails> {
    const gateway = this.requireGateway();
    const keySecret = this.env.RAZORPAY_KEY_SECRET;
    if (keySecret === undefined) throw orderError(OrderErrorCode.PaymentsUnavailable);
    const session = await this.tokens.resolve(token);
    if (session === undefined) throw orderError(OrderErrorCode.CheckoutTokenInvalid);
    const order = await this.lifecycle.orders.findOrder(
      this.lifecycle.orders.primary,
      session.orderId,
    );
    if (order?.buyerId !== session.buyerId) throw orderError(OrderErrorCode.CheckoutTokenInvalid);

    const signed = verifyCheckoutSignature({
      orderId: input.razorpayOrderId,
      paymentId: input.razorpayPaymentId,
      signature: input.razorpaySignature,
      keySecret,
    });
    if (!signed) {
      await this.lifecycle.logPayment(this.lifecycle.orders.primary, {
        orderId: order.id,
        userId: order.buyerId,
        kind: 'checkout_verification_failed',
        razorpayOrderId: input.razorpayOrderId,
        razorpayPaymentId: input.razorpayPaymentId,
        errorCode: OrderErrorCode.SignatureInvalid,
      });
      throw orderError(OrderErrorCode.SignatureInvalid);
    }
    if (order.razorpayOrderId !== input.razorpayOrderId) {
      throw orderError(OrderErrorCode.PaymentMismatch);
    }
    const payment = await this.call((g) => g.fetchPayment(input.razorpayPaymentId));
    if (payment.order_id !== input.razorpayOrderId)
      throw orderError(OrderErrorCode.PaymentMismatch);

    const { value } = await this.lifecycle.run<StoredVerifyResponse>({
      userId: order.buyerId,
      requireActiveUser: false,
      idempotency: {
        scope: OrderIdempotencyScope.Verify,
        key,
        path: `/v1/checkout/${order.id}/verify`,
        body: input,
        status: 200,
        isStored: isStoredVerify,
      },
      work: async (tx, effects) => {
        const outcome = await this.markPaid(tx, effects, { payment });
        if (outcome === 'paid' || outcome === 'already_paid') {
          await this.lifecycle.logPayment(tx, {
            orderId: order.id,
            userId: order.buyerId,
            kind: 'checkout_verified',
            razorpayOrderId: input.razorpayOrderId,
            razorpayPaymentId: input.razorpayPaymentId,
            amountPaise: payment.amount,
            status: payment.status,
          });
        }
        return { orderId: order.id, outcome };
      },
    });
    switch (value.outcome) {
      case 'paid':
      case 'already_paid':
        return this.details(order.id, order.buyerId, gateway);
      case 'late':
        throw orderError(OrderErrorCode.InvalidState);
      case 'mismatch':
      case 'not_paid':
      case 'unknown_order':
        throw orderError(OrderErrorCode.PaymentMismatch);
    }
  }

  private async details(
    orderId: string,
    buyerId: string,
    gateway: PaymentGateway,
  ): Promise<CheckoutDetails> {
    const order = await this.lifecycle.orders.findOrder(this.lifecycle.orders.primary, orderId);
    if (
      order?.buyerId !== buyerId ||
      order.method !== 'secure_pay' ||
      order.razorpayOrderId === null
    ) {
      throw orderError(OrderErrorCode.CheckoutTokenInvalid);
    }
    const listing = (
      await this.lifecycle.orders.listingSummaries(
        [order.listingId],
        this.env.MEDIA_PUBLIC_BASE_URL,
      )
    ).get(order.listingId);
    return {
      orderId: order.id,
      razorpayOrderId: order.razorpayOrderId,
      keyId: gateway.keyId,
      amountPaise: order.totalPaise,
      currency: 'INR',
      listingTitle: listing?.title ?? '',
      status: order.status,
    };
  }
}
