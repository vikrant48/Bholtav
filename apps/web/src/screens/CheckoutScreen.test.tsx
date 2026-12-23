// @vitest-environment jsdom
import type { VerifyPaymentRequest } from '@bholtav/validation';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RazorpayConstructor } from '@/lib/orders/razorpay';
import { apiError, fakeApi } from '@/test-utils/fake-api';
import { CHECKOUT_TOKEN, makeCheckoutDetails, ORDER_ID } from '@/test-utils/orders';
import { renderWithProviders } from '@/test-utils/render';
import { CheckoutScreen } from './CheckoutScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => window.location.pathname,
}));

const CHECKOUT = `/v1/checkout/${CHECKOUT_TOKEN}`;
const PAYMENT: VerifyPaymentRequest = {
  razorpayOrderId: 'order_TEST1234567',
  razorpayPaymentId: 'pay_TEST7654321',
  razorpaySignature: 'a'.repeat(64),
};

/** A stand-in for Razorpay Checkout that succeeds as soon as it is opened (test code only). */
function fakeRazorpay(): { options: () => unknown } {
  let received: unknown = null;
  const Razorpay = vi.fn(function (
    this: unknown,
    options: ConstructorParameters<RazorpayConstructor>[0],
  ) {
    received = options;
    return {
      on: vi.fn(),
      open: () => {
        options.handler({
          razorpay_order_id: PAYMENT.razorpayOrderId,
          razorpay_payment_id: PAYMENT.razorpayPaymentId,
          razorpay_signature: PAYMENT.razorpaySignature,
        });
      },
    };
  });
  window.Razorpay = Razorpay;
  return { options: () => received };
}

/** No website session: the checkout token alone identifies the order. */
function checkoutApi(routes: Parameters<typeof fakeApi>[0]) {
  return fakeApi({
    'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid'),
    [`GET ${CHECKOUT}`]: () => Response.json(makeCheckoutDetails()),
    ...routes,
  });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Reflect.deleteProperty(window, 'Razorpay');
});

describe('CheckoutScreen', () => {
  it('opens Razorpay Checkout without prefill and has the server verify the payment', async () => {
    const razorpay = fakeRazorpay();
    const api = checkoutApi({
      [`POST ${CHECKOUT}/verify`]: () => Response.json(makeCheckoutDetails({ status: 'paid' })),
    });
    renderWithProviders(
      <CheckoutScreen orderId={ORDER_ID} token={CHECKOUT_TOKEN} returnToApp={false} />,
      { fetch: api.fetch },
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Pay ₹35,700' }));

    expect(await screen.findByText('Payment successful')).toBeTruthy();
    const [verify] = api.callsTo('POST', `${CHECKOUT}/verify`);
    expect(verify?.body).toEqual(PAYMENT);
    expect(verify?.headers.get('Idempotency-Key')).toBeTruthy();
    expect(razorpay.options()).toMatchObject({
      key: 'rzp_test_public123',
      order_id: 'order_TEST1234567',
      amount: 3_570_000,
      currency: 'INR',
    });
    expect(razorpay.options()).not.toHaveProperty('prefill');
    expect(screen.getByRole('link', { name: 'View order' }).getAttribute('href')).toBe(
      `/orders/${ORDER_ID}`,
    );
  });

  it('offers a retry when the server cannot confirm the payment', async () => {
    fakeRazorpay();
    const api = checkoutApi({
      [`POST ${CHECKOUT}/verify`]: () => apiError(400, 'order.signature_invalid'),
    });
    renderWithProviders(
      <CheckoutScreen orderId={ORDER_ID} token={CHECKOUT_TOKEN} returnToApp={false} />,
      { fetch: api.fetch },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Pay ₹35,700' }));
    expect(
      await screen.findByText(
        'We could not confirm this payment. If money was taken, it will be refunded.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
