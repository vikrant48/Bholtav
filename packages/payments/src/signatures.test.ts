import { describe, expect, it } from 'vitest';
import {
  checkoutSignature,
  verifyCheckoutSignature,
  verifyWebhookSignature,
  webhookSignature,
} from './signatures.js';

describe('webhook signatures', () => {
  // RFC 4231 test case 2 (HMAC-SHA256).
  const body = 'what do ya want for nothing?';
  const expected = '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843';

  it('matches the RFC 4231 vector', () => {
    expect(webhookSignature(body, 'Jefe')).toBe(expected);
    expect(webhookSignature(Buffer.from(body), 'Jefe')).toBe(expected);
  });

  it('accepts the right signature over the raw body only', () => {
    expect(verifyWebhookSignature(body, expected, 'Jefe')).toBe(true);
    expect(verifyWebhookSignature(Buffer.from(body), expected.toUpperCase(), 'Jefe')).toBe(true);
    expect(verifyWebhookSignature(`${body} `, expected, 'Jefe')).toBe(false);
    expect(verifyWebhookSignature(body, expected, 'other')).toBe(false);
    expect(verifyWebhookSignature(body, undefined, 'Jefe')).toBe(false);
    expect(verifyWebhookSignature(body, 'not-hex', 'Jefe')).toBe(false);
    expect(verifyWebhookSignature(body, expected, '')).toBe(false);
  });
});

describe('checkout signatures', () => {
  const orderId = 'order_IluGWxBm9U8zJ8';
  const paymentId = 'pay_IH4NVgf4Dreq1l';
  const signature = '34e54fc403561b4f9bd4df51fe30b7c8f9d614d823e82a8e4389a8669f5af0b2';

  it('is HMAC-SHA256 of "<order>|<payment>" with the key secret', () => {
    expect(checkoutSignature(orderId, paymentId, 'test_key_secret')).toBe(signature);
  });

  it('verifies timing-safely and refuses swapped or foreign values', () => {
    const keySecret = 'test_key_secret';
    expect(verifyCheckoutSignature({ orderId, paymentId, signature, keySecret })).toBe(true);
    expect(
      verifyCheckoutSignature({ orderId: paymentId, paymentId: orderId, signature, keySecret }),
    ).toBe(false);
    expect(verifyCheckoutSignature({ orderId, paymentId: 'pay_other', signature, keySecret })).toBe(
      false,
    );
    expect(
      verifyCheckoutSignature({ orderId, paymentId, signature: signature.slice(2), keySecret }),
    ).toBe(false);
  });
});
