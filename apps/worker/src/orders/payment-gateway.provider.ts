import type { Provider } from '@nestjs/common';
import { type PaymentGateway, RazorpayClient } from '@bholtav/payments';
import { ENV, type Env } from '../config/env.js';

/** Injection token of the payment gateway (`PaymentGateway | null`; tests provide their own). */
export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

/**
 * The Razorpay client (escrow release and refunds of the order timers, Step 17), or null when the
 * keys are not configured: then Secure Pay is unavailable and no paid orders exist.
 */
export function createPaymentGateway(env: Env): PaymentGateway | null {
  if (env.RAZORPAY_KEY_ID === undefined || env.RAZORPAY_KEY_SECRET === undefined) return null;
  return new RazorpayClient({
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    baseUrl: env.RAZORPAY_API_BASE_URL,
  });
}

export const paymentGatewayProvider: Provider = {
  provide: PAYMENT_GATEWAY,
  inject: [ENV],
  useFactory: createPaymentGateway,
};
