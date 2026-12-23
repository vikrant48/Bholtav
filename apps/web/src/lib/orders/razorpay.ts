import type { CheckoutDetails, VerifyPaymentRequest } from '@bholtav/validation';
import { loadScript } from '@/lib/load-script';

/*
 * Razorpay Checkout (Standard Web Checkout) on the checkout page. Only the public key ID (from the
 * API) is used here; the key secret stays on the server, which verifies every payment's signature.
 * No prefill: Bholtav never passes the buyer's phone number or email to the payment window.
 */

export const RAZORPAY_CHECKOUT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

interface RazorpaySuccessResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  theme: { color: string };
  handler: (response: RazorpaySuccessResponse) => void;
  modal: { ondismiss: () => void; confirm_close: boolean };
}

interface RazorpayInstance {
  open: () => void;
  on: (event: 'payment.failed', callback: (response: unknown) => void) => void;
}

export type RazorpayConstructor = new (options: RazorpayOptions) => RazorpayInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

/**
 * - `success`: Razorpay handed back a payment (still to be verified by the server);
 * - `failed`: an attempt failed and the buyer closed the window;
 * - `dismissed`: the buyer closed the window without paying;
 * - `unavailable`: the checkout script could not be loaded.
 */
export type CheckoutOutcome =
  | { kind: 'success'; payment: VerifyPaymentRequest }
  | { kind: 'failed' }
  | { kind: 'dismissed' }
  | { kind: 'unavailable' };

/** The checkout constructor, once Razorpay's script has defined it. */
function loadedRazorpay(): RazorpayConstructor | null {
  return window.Razorpay ?? null;
}

async function razorpay(): Promise<RazorpayConstructor | null> {
  const ready = loadedRazorpay();
  if (ready !== null) return ready;
  try {
    await loadScript(RAZORPAY_CHECKOUT_SRC);
  } catch {
    return null;
  }
  return loadedRazorpay();
}

/**
 * Opens the payment window for an order. Razorpay lets the buyer retry a failed attempt inside the
 * window, so the outcome is decided when a payment succeeds or the window is closed.
 */
export async function openRazorpayCheckout(
  details: CheckoutDetails,
  options: { name: string; color: string },
): Promise<CheckoutOutcome> {
  const Razorpay = await razorpay();
  if (Razorpay === null) return { kind: 'unavailable' };
  return new Promise<CheckoutOutcome>((resolve) => {
    let failed = false;
    let settled = false;
    const settle = (outcome: CheckoutOutcome) => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };
    const checkout = new Razorpay({
      key: details.keyId,
      amount: details.amountPaise,
      currency: details.currency,
      name: options.name,
      description: details.listingTitle,
      order_id: details.razorpayOrderId,
      theme: { color: options.color },
      handler: (response) => {
        settle({
          kind: 'success',
          payment: {
            razorpayOrderId: response.razorpay_order_id,
            razorpayPaymentId: response.razorpay_payment_id,
            razorpaySignature: response.razorpay_signature,
          },
        });
      },
      modal: {
        confirm_close: true,
        ondismiss: () => {
          settle({ kind: failed ? 'failed' : 'dismissed' });
        },
      },
    });
    checkout.on('payment.failed', () => {
      failed = true;
    });
    checkout.open();
  });
}
