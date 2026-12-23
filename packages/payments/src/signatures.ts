import { createHmac, timingSafeEqual } from 'node:crypto';

const HEX_SHA256 = /^[0-9a-f]{64}$/i;

function hmacSha256Hex(data: string | Uint8Array, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('hex');
}

/** Timing-safe comparison of a received hex signature with the expected one. */
function signatureMatches(expectedHex: string, received: string): boolean {
  if (!HEX_SHA256.test(received)) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = Buffer.from(received, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/**
 * The signature Razorpay Checkout returns after a payment:
 * HMAC-SHA256(`<razorpay_order_id>|<razorpay_payment_id>`) with the key secret, hex.
 */
export function checkoutSignature(orderId: string, paymentId: string, keySecret: string): string {
  return hmacSha256Hex(`${orderId}|${paymentId}`, keySecret);
}

/** Verifies the `razorpay_signature` that Checkout hands to the browser (never trust it unchecked). */
export function verifyCheckoutSignature(input: {
  readonly orderId: string;
  readonly paymentId: string;
  readonly signature: string;
  readonly keySecret: string;
}): boolean {
  if (input.keySecret === '') return false;
  return signatureMatches(
    checkoutSignature(input.orderId, input.paymentId, input.keySecret),
    input.signature,
  );
}

/** The `X-Razorpay-Signature` of a webhook: HMAC-SHA256 of the RAW request body, hex. */
export function webhookSignature(rawBody: string | Uint8Array, webhookSecret: string): string {
  return hmacSha256Hex(rawBody, webhookSecret);
}

/**
 * Verifies a webhook delivery. `rawBody` must be the exact bytes received (a re-serialised JSON
 * body does not match).
 */
export function verifyWebhookSignature(
  rawBody: string | Uint8Array,
  signature: string | undefined,
  webhookSecret: string,
): boolean {
  if (signature === undefined || webhookSecret === '') return false;
  return signatureMatches(webhookSignature(rawBody, webhookSecret), signature);
}
