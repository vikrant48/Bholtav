import { z } from 'zod';

const keyIdSchema = z.string().regex(/^rzp_(test|live)_[A-Za-z0-9]+$/, 'Not a Razorpay key ID');

/**
 * Razorpay environment variables, shared by the API and the worker (spread into a service's
 * own env schema). All optional: without keys Secure Pay is unavailable. Secrets live only in
 * the environment / AWS Secrets Manager; the key ID is public and reaches clients via the API.
 */
export const razorpayEnvShape = {
  RAZORPAY_KEY_ID: keyIdSchema.optional(),
  RAZORPAY_KEY_SECRET: z.string().min(1).optional(),
  /** Secret of the dashboard webhook (`X-Razorpay-Signature`). Only the API needs it. */
  RAZORPAY_WEBHOOK_SECRET: z.string().min(1).optional(),
  RAZORPAY_API_BASE_URL: z.url({ protocol: /^https?$/ }).default('https://api.razorpay.com'),
} as const;

export interface RazorpayEnv {
  readonly RAZORPAY_KEY_ID?: string | undefined;
  readonly RAZORPAY_KEY_SECRET?: string | undefined;
  readonly RAZORPAY_WEBHOOK_SECRET?: string | undefined;
  readonly RAZORPAY_API_BASE_URL: string;
}

/** Adds the "key ID and key secret: both or neither" rule to a service's env schema. */
export function refineRazorpayEnv(
  env: Pick<RazorpayEnv, 'RAZORPAY_KEY_ID' | 'RAZORPAY_KEY_SECRET'>,
  ctx: z.RefinementCtx,
): void {
  if ((env.RAZORPAY_KEY_ID === undefined) !== (env.RAZORPAY_KEY_SECRET === undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: ['RAZORPAY_KEY_ID'],
      message: 'Set both RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, or neither',
    });
  }
}

export const razorpayEnvSchema = z.object(razorpayEnvShape).superRefine(refineRazorpayEnv);

/** Whether this key ID belongs to Razorpay test mode. */
export function isTestModeKey(keyId: string): boolean {
  return keyId.startsWith('rzp_test_');
}

/**
 * Outside production only test-mode keys are allowed: a live key on a developer machine or in a
 * test run could move real money. Call at start-up.
 */
export function assertTestModeKey(keyId: string | undefined, nodeEnv: string | undefined): void {
  if (keyId === undefined) return;
  if (nodeEnv !== 'production' && keyId.startsWith('rzp_live_')) {
    throw new Error(
      'Live Razorpay keys (rzp_live_...) are refused outside production: use test-mode keys (rzp_test_...)',
    );
  }
}
