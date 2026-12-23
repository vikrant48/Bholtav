import { Module } from '@nestjs/common';
import { type PaymentGateway, RazorpayClient } from '@bholtav/payments';
import { ENV, type Env } from '../config/env.js';

/**
 * Injection token of the payment provider (Razorpay, Step 17): a `PaymentGateway`, or `null` when
 * the Razorpay keys are not configured (Secure Pay is then unavailable). Tests replace it with an
 * implementation from their own code.
 */
export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

/** The configured gateway, or null without keys. */
export function createPaymentGateway(env: Env): PaymentGateway | null {
  if (env.RAZORPAY_KEY_ID === undefined || env.RAZORPAY_KEY_SECRET === undefined) return null;
  return new RazorpayClient({
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    baseUrl: env.RAZORPAY_API_BASE_URL,
  });
}

@Module({
  providers: [{ provide: PAYMENT_GATEWAY, inject: [ENV], useFactory: createPaymentGateway }],
  exports: [PAYMENT_GATEWAY],
})
export class PaymentsModule {}
