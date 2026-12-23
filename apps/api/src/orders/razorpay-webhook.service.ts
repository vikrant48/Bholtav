import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { enqueuePayoutAccountEvent, OrderOutboxEvent, type Tx } from '@bholtav/db';
import {
  parseRazorpayWebhook,
  payoutStatusFromRazorpay,
  type RazorpayRouteProduct,
  type RazorpayWebhookEvent,
  verifyWebhookSignature,
} from '@bholtav/payments';
import { ENV, type Env } from '../config/env.js';
import { type OrderEffects, OrderLifecycle } from './order-lifecycle.service.js';
import { OrderPaymentsService } from './order-payments.service.js';

/** A delivery ID we accept from the `X-Razorpay-Event-Id` header. */
const EVENT_ID = /^[A-Za-z0-9_-]{1,200}$/;

/** What handling a delivery did (for tests and logs). */
export type WebhookResult = 'handled' | 'duplicate' | 'ignored';

/** Fields Razorpay asks the seller to clarify, as stored (references only, never values). */
export function requirementsOf(
  product: RazorpayRouteProduct | undefined,
): { field: string; reason: string | null }[] | null {
  const list = product?.requirements ?? [];
  const mapped = list.flatMap((item) => {
    const field = item.field_reference ?? null;
    return field === null
      ? []
      : [{ field: field.slice(0, 200), reason: item.reason_code?.slice(0, 200) ?? null }];
  });
  return mapped.length === 0 ? null : mapped;
}

/**
 * Razorpay webhooks (brief §5: signature verified, idempotent; Step 17).
 *
 * - The `X-Razorpay-Signature` is checked over the RAW body with RAZORPAY_WEBHOOK_SECRET; a bad
 *   one is 401 and a `webhook_rejected` log row (the body is not stored).
 * - Each delivery is recorded in `webhook_events` (provider `razorpay`, the
 *   `X-Razorpay-Event-Id`) in the transaction that handles it: a duplicate delivery changes
 *   nothing and answers 200; a failure rolls back (dedupe row included) and answers 5xx, so
 *   Razorpay retries.
 * - `payment.authorized` / `payment.captured` / `order.paid` → `markPaid` (the same path as the
 *   checkout verification); `payment.failed` → logged + `order.payment_failed` (the order stays
 *   awaiting payment until its deadline); `refund.*` → refund status; `transfer.processed` →
 *   the order's transfer ID; `product.route.*` / `account.*` → the seller's payout account
 *   status. Other events are acknowledged and ignored.
 */
@Injectable()
export class RazorpayWebhookService {
  private readonly logger = new Logger(RazorpayWebhookService.name);

  constructor(
    private readonly lifecycle: OrderLifecycle,
    private readonly payments: OrderPaymentsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async handle(
    signature: string | undefined,
    eventIdHeader: string | undefined,
    rawBody: Buffer | undefined,
  ): Promise<WebhookResult> {
    const secret = this.env.RAZORPAY_WEBHOOK_SECRET;
    const eventId =
      eventIdHeader !== undefined && EVENT_ID.test(eventIdHeader) ? eventIdHeader : null;
    if (
      secret === undefined ||
      rawBody === undefined ||
      !verifyWebhookSignature(rawBody, signature, secret)
    ) {
      try {
        await this.lifecycle.logPayment(this.lifecycle.orders.primary, {
          kind: 'webhook_rejected',
          razorpayEventId: eventId,
          errorCode: secret === undefined ? 'webhook.not_configured' : 'webhook.signature_invalid',
        });
      } catch (error) {
        this.logger.warn(
          `Could not log a rejected webhook: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      throw new UnauthorizedException('webhook.signature_invalid');
    }
    let event: RazorpayWebhookEvent;
    try {
      event = parseRazorpayWebhook(rawBody);
    } catch {
      throw new BadRequestException('webhook.payload_invalid');
    }
    if (event.invalidEntities.length > 0) {
      this.logger.warn(`Razorpay ${event.event}: unexpected ${event.invalidEntities.join(', ')}`);
    }
    // Razorpay always sends the header; a hash of the signed body is a stable fallback.
    const deliveryId =
      eventId ?? `sha256-${createHash('sha256').update(rawBody).digest('hex').slice(0, 64)}`;

    const { value } = await this.lifecycle.run<WebhookResult>({
      requireActiveUser: false,
      work: async (tx, effects) => {
        if (!(await this.lifecycle.orders.claimWebhookEvent(tx, deliveryId, event.event))) {
          return 'duplicate';
        }
        await this.lifecycle.logPayment(tx, {
          kind: 'webhook_received',
          razorpayEventId: deliveryId,
          razorpayOrderId: event.payment?.order_id ?? event.order?.id ?? null,
          razorpayPaymentId: event.payment?.id ?? null,
          razorpayRefundId: event.refund?.id ?? null,
          razorpayTransferId: event.transfer?.id ?? null,
          details: { event: event.event },
        });
        return this.dispatch(tx, effects, event, deliveryId);
      },
    });
    return value;
  }

  private async dispatch(
    tx: Tx,
    effects: OrderEffects,
    event: RazorpayWebhookEvent,
    deliveryId: string,
  ): Promise<WebhookResult> {
    const name = event.event;
    if (name === 'payment.authorized' || name === 'payment.captured' || name === 'order.paid') {
      if (event.payment === undefined) return 'ignored';
      const outcome = await this.payments.markPaid(tx, effects, {
        payment: event.payment,
        razorpayEventId: deliveryId,
      });
      if (outcome === 'unknown_order') this.logger.warn(`Razorpay ${name}: no matching order`);
      return 'handled';
    }
    if (name === 'payment.failed') {
      const payment = event.payment;
      if (payment === undefined) return 'ignored';
      const razorpayOrderId = payment.order_id ?? null;
      const order =
        razorpayOrderId === null
          ? undefined
          : await this.lifecycle.orders.findOrderByRazorpayOrderId(tx, razorpayOrderId);
      await this.lifecycle.logPayment(tx, {
        orderId: order?.id ?? null,
        userId: order?.buyerId ?? null,
        kind: 'payment_failed',
        razorpayEventId: deliveryId,
        razorpayOrderId: payment.order_id ?? null,
        razorpayPaymentId: payment.id,
        amountPaise: payment.amount,
        status: payment.status,
        errorCode: payment.error_code?.slice(0, 128) ?? null,
        details: {
          reason: payment.error_reason ?? null,
          source: payment.error_source ?? null,
          step: payment.error_step ?? null,
          method: payment.method ?? null,
        },
      });
      // The buyer may try again until the payment deadline: the order stays awaiting payment.
      if (order?.status === 'awaiting_payment') {
        await this.lifecycle.event(tx, OrderOutboxEvent.PaymentFailed, order, 'system');
      }
      return 'handled';
    }
    if (name === 'refund.processed' || name === 'refund.failed') {
      const refund = event.refund;
      if (refund === undefined) return 'ignored';
      const order =
        (await this.lifecycle.orders.findOrderByRefundId(tx, refund.id)) ??
        (await this.lifecycle.orders.findOrderByPaymentId(tx, refund.payment_id));
      const status = name === 'refund.processed' ? 'processed' : 'failed';
      if (order !== undefined && (order.refundId === null || order.refundId === refund.id)) {
        await this.lifecycle.orders.updateOrder(tx, order.id, {
          refundId: refund.id,
          refundStatus: status,
        });
      }
      await this.lifecycle.logPayment(tx, {
        orderId: order?.id ?? null,
        userId: order?.buyerId ?? null,
        kind: status === 'processed' ? 'refund_processed' : 'refund_failed',
        razorpayEventId: deliveryId,
        razorpayPaymentId: refund.payment_id,
        razorpayRefundId: refund.id,
        amountPaise: refund.amount,
        status,
      });
      return 'handled';
    }
    if (name === 'transfer.processed' || name === 'transfer.failed') {
      const transfer = event.transfer;
      if (transfer === undefined) return 'ignored';
      const paymentId = transfer.source ?? null;
      const order =
        paymentId === null
          ? undefined
          : await this.lifecycle.orders.findOrderByPaymentId(tx, paymentId);
      if (
        name === 'transfer.processed' &&
        order !== undefined &&
        order.razorpayTransferId === null
      ) {
        await this.lifecycle.orders.updateOrder(tx, order.id, { razorpayTransferId: transfer.id });
      }
      await this.lifecycle.logPayment(tx, {
        orderId: order?.id ?? null,
        userId: order?.sellerId ?? null,
        kind: name === 'transfer.processed' ? 'transfer_created' : 'transfer_failed',
        razorpayEventId: deliveryId,
        razorpayPaymentId: transfer.source ?? null,
        razorpayTransferId: transfer.id,
        amountPaise: transfer.amount,
        status: transfer.status.slice(0, 64),
        errorCode: transfer.error?.code?.slice(0, 128) ?? null,
        details: { onHold: transfer.on_hold ?? null },
      });
      return 'handled';
    }
    if (name.startsWith('product.route.') || name.startsWith('account.')) {
      const suffix = name.slice(name.lastIndexOf('.') + 1);
      const accountId = event.product?.account_id ?? event.account?.id ?? null;
      const status =
        payoutStatusFromRazorpay(suffix) ??
        (event.product === undefined
          ? undefined
          : payoutStatusFromRazorpay(event.product.activation_status));
      if (accountId === null || status === undefined) return 'ignored';
      const account = await this.lifecycle.orders.lockPayoutAccountByRazorpayId(tx, accountId);
      if (account === undefined) {
        this.logger.warn(`Razorpay ${name}: no payout account ${accountId}`);
        return 'ignored';
      }
      const requirements = name.startsWith('product.route.')
        ? requirementsOf(event.product)
        : account.requirements;
      if (account.status !== status || name.startsWith('product.route.')) {
        await this.lifecycle.orders.updatePayoutAccount(tx, account.userId, {
          status,
          requirements: status === 'needs_clarification' ? requirements : null,
        });
      }
      if (account.status !== status) {
        await enqueuePayoutAccountEvent(tx, {
          userId: account.userId,
          status,
          previousStatus: account.status,
        });
        await this.lifecycle.logPayment(tx, {
          userId: account.userId,
          kind: 'account_status_changed',
          razorpayEventId: deliveryId,
          status,
          details: { previousStatus: account.status, event: name },
        });
      }
      return 'handled';
    }
    this.logger.log(`Razorpay ${name}: not handled`);
    return 'ignored';
  }
}
