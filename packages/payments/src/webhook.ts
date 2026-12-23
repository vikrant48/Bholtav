import { z } from 'zod';
import {
  razorpayLinkedAccountSchema,
  razorpayOrderSchema,
  razorpayPaymentSchema,
  razorpayRefundSchema,
  razorpayRouteProductSchema,
  razorpayTransferSchema,
  type RazorpayLinkedAccount,
  type RazorpayOrder,
  type RazorpayPayment,
  type RazorpayRefund,
  type RazorpayRouteProduct,
  type RazorpayTransfer,
} from './schemas.js';

/** Webhook events the platform subscribes to (configure these in the Razorpay dashboard). */
export const RAZORPAY_WEBHOOK_EVENTS = [
  'payment.authorized',
  'payment.captured',
  'payment.failed',
  'order.paid',
  'refund.processed',
  'refund.failed',
  'transfer.processed',
  'transfer.failed',
  'product.route.under_review',
  'product.route.needs_clarification',
  'product.route.activated',
  'product.route.rejected',
  'account.activated',
  'account.suspended',
  'account.rejected',
  'account.under_review',
  'account.needs_clarification',
] as const;

const envelopeSchema = z.object({
  entity: z.literal('event'),
  event: z.string().min(1),
  account_id: z.string().nullish(),
  contains: z.array(z.string()).nullish(),
  payload: z.record(z.string(), z.unknown()),
  created_at: z.number().int(),
});

/** A webhook delivery, with the entities we use parsed (and everything else dropped). */
export interface RazorpayWebhookEvent {
  readonly event: string;
  /** Unix seconds. */
  readonly createdAt: number;
  readonly payment?: RazorpayPayment;
  readonly order?: RazorpayOrder;
  readonly refund?: RazorpayRefund;
  readonly transfer?: RazorpayTransfer;
  readonly account?: RazorpayLinkedAccount;
  readonly product?: RazorpayRouteProduct;
  /** Payload keys that were present but did not match the expected shape (log them). */
  readonly invalidEntities: readonly string[];
}

export class RazorpayWebhookParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RazorpayWebhookParseError';
  }
}

/**
 * Parses a webhook body. Call only AFTER {@link verifyWebhookSignature} succeeded.
 * Throws {@link RazorpayWebhookParseError} when the body is not a Razorpay event.
 */
export function parseRazorpayWebhook(rawBody: string | Uint8Array): RazorpayWebhookEvent {
  let json: unknown;
  try {
    json = JSON.parse(
      typeof rawBody === 'string' ? rawBody : Buffer.from(rawBody).toString('utf8'),
    ) as unknown;
  } catch {
    throw new RazorpayWebhookParseError('Webhook body is not JSON');
  }
  const envelope = envelopeSchema.safeParse(json);
  if (!envelope.success)
    throw new RazorpayWebhookParseError('Webhook body is not a Razorpay event');

  const { payload } = envelope.data;
  const invalidEntities: string[] = [];

  function entity<T>(keys: readonly string[], schema: z.ZodType<T>): T | undefined {
    for (const key of keys) {
      const wrapper = payload[key];
      if (wrapper === undefined || wrapper === null) continue;
      const value = typeof wrapper === 'object' && 'entity' in wrapper ? wrapper.entity : undefined;
      const parsed = schema.safeParse(value);
      if (parsed.success) return parsed.data;
      invalidEntities.push(key);
    }
    return undefined;
  }

  const payment = entity(['payment'], razorpayPaymentSchema);
  const order = entity(['order'], razorpayOrderSchema);
  const refund = entity(['refund'], razorpayRefundSchema);
  const transfer = entity(['transfer'], razorpayTransferSchema);
  const account = entity(['account'], razorpayLinkedAccountSchema);
  const product = entity(['merchant_product', 'product'], razorpayRouteProductSchema);

  return {
    event: envelope.data.event,
    createdAt: envelope.data.created_at,
    ...(payment ? { payment } : {}),
    ...(order ? { order } : {}),
    ...(refund ? { refund } : {}),
    ...(transfer ? { transfer } : {}),
    ...(account ? { account } : {}),
    ...(product ? { product } : {}),
    invalidEntities,
  };
}
