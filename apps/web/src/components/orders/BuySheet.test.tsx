// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { CHECKOUT_TOKEN, makeOrder, makePurchaseOptions, ORDER_ID } from '@/test-utils/orders';
import { renderWithProviders } from '@/test-utils/render';
import { PUBLIC_LISTING_ID } from '@/test-utils/search';
import { BuySheet } from './BuySheet';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => window.location.pathname,
}));

const CHECKOUT_URL = `/pay/${ORDER_ID}?token=${CHECKOUT_TOKEN}`;

function signedIn(routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession()),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    ...routes,
  });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('BuySheet', () => {
  it('shows the Secure Pay fee breakdown and continues to the checkout page', async () => {
    const api = signedIn({
      'POST /v1/orders': () =>
        Response.json(makeOrder({ status: 'awaiting_payment', allowedActions: ['pay'] }), {
          status: 201,
        }),
      [`POST /v1/orders/${ORDER_ID}/checkout-session`]: () =>
        Response.json(
          { token: CHECKOUT_TOKEN, expiresAt: '2099-12-24T10:15:00.000Z', url: CHECKOUT_URL },
          { status: 201 },
        ),
    });
    renderWithProviders(
      <BuySheet listingId={PUBLIC_LISTING_ID} options={makePurchaseOptions()} onClose={vi.fn()} />,
      { fetch: api.fetch },
    );

    // Meet in person is chosen first, with the safety tips.
    expect(screen.getByText('Never pay in advance outside Bholtav.')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /^Secure Pay/ }));
    expect(screen.getByText('Item ₹35,000 + buyer protection ₹700 = ₹35,700')).toBeTruthy();
    expect(screen.getByText('Buyer protection (2%)')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Continue to pay ₹35,700' }));
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(CHECKOUT_URL);
    });
    const [create] = api.callsTo('POST', '/v1/orders');
    expect(create?.body).toEqual({ listingId: PUBLIC_LISTING_ID, method: 'secure_pay' });
    expect(create?.headers.get('Idempotency-Key')).toBeTruthy();
  });

  it('keeps Secure Pay off when the seller does not offer it', () => {
    const api = signedIn();
    renderWithProviders(
      <BuySheet
        listingId={PUBLIC_LISTING_ID}
        options={makePurchaseOptions({ securePayAvailable: false, buyerFeePaise: 0 })}
        onClose={vi.fn()}
      />,
      { fetch: api.fetch },
    );
    const securePay = screen.getByRole<HTMLInputElement>('radio', { name: /^Secure Pay/ });
    expect(securePay.disabled).toBe(true);
    expect(screen.getByText('Secure Pay is not available for this item.')).toBeTruthy();
    expect(screen.queryByText(/buyer protection/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Reserve and meet' })).toBeTruthy();
  });
});
