// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, makeProfile, makeSession, makeUser } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import { PUBLIC_LISTING_ID, SELLER_ID } from '@/test-utils/search';
import { ProductActions, type ProductActionsProps } from './ProductActions';

const PATH = `/item/iphone-13-128-gb-${PUBLIC_LISTING_ID}`;
const URL = `https://bholtav.test${PATH}`;

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => window.location.pathname,
}));

function signedOut() {
  return fakeApi({ 'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid') });
}

function signedIn(routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession()),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    ...routes,
  });
}

function renderActions(
  fetch: typeof globalThis.fetch,
  listing: Partial<ProductActionsProps['listing']> = {},
) {
  return renderWithProviders(
    <ProductActions
      listing={{
        id: PUBLIC_LISTING_ID,
        title: 'iPhone 13, 128 GB',
        status: 'active',
        sellerId: SELLER_ID,
        ...listing,
      }}
      shareUrl={URL}
      shareText="iPhone 13, 128 GB for ₹35,000 on Bholtav"
    />,
    { fetch },
  );
}

function button(name: string): HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('button', { name });
}

beforeEach(() => {
  window.history.replaceState(null, '', PATH);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Reflect.deleteProperty(navigator, 'share');
  Reflect.deleteProperty(navigator, 'clipboard');
});

describe('ProductActions', () => {
  it('shows the six buttons and sends signed-out buyers to sign-in and back', async () => {
    const api = signedOut();
    renderActions(api.fetch);
    for (const name of ['Make an offer', 'Buy now', 'Chat', 'Save', 'Share', 'Report']) {
      expect(button(name).disabled).toBe(false);
    }
    await waitFor(() => {
      expect(api.callsTo('POST', '/v1/auth/refresh')).toHaveLength(1);
    });
    fireEvent.click(button('Make an offer'));
    expect(router.push).toHaveBeenCalledWith(`/login?next=${encodeURIComponent(PATH)}`);
    fireEvent.click(button('Save'));
    expect(router.push).toHaveBeenCalledTimes(2);
  });

  it('tells signed-in buyers the feature is coming soon', async () => {
    const { auth } = renderActions(signedIn().fetch);
    await waitFor(() => {
      expect(auth().status).toBe('signed-in');
    });
    fireEvent.click(button('Chat'));
    expect(
      screen.getByText('Coming soon. This will be available in an upcoming update.'),
    ).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("replaces the buyer buttons on the seller's own listing", async () => {
    renderActions(signedIn().fetch, { sellerId: makeUser().id });
    expect(await screen.findByText('This is your listing.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Manage in My listings' }).getAttribute('href')).toBe(
      '/my-listings',
    );
    expect(screen.queryByRole('button', { name: 'Make an offer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull();
    expect(button('Share')).toBeTruthy();
  });

  it('disables Buy now while the listing is reserved', () => {
    renderActions(signedOut().fetch, { status: 'reserved' });
    expect(
      screen.getByText('Reserved for another buyer right now. You can still make an offer.'),
    ).toBeTruthy();
    expect(button('Buy now').disabled).toBe(true);
    expect(button('Make an offer').disabled).toBe(false);
  });

  it('disables Make offer, Buy now and Chat once sold', () => {
    renderActions(signedOut().fetch, { status: 'sold' });
    expect(screen.getByText('This item has been sold.')).toBeTruthy();
    expect(button('Make an offer').disabled).toBe(true);
    expect(button('Buy now').disabled).toBe(true);
    expect(button('Chat').disabled).toBe(true);
    expect(button('Save').disabled).toBe(false);
    expect(button('Share').disabled).toBe(false);
  });

  it('copies the link when the browser has no share sheet', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderActions(signedOut().fetch);
    fireEvent.click(button('Share'));
    expect(await screen.findByText('Link copied')).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(URL);
  });

  it('uses the native share sheet when there is one', async () => {
    const share = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    renderActions(signedOut().fetch);
    fireEvent.click(button('Share'));
    await waitFor(() => {
      expect(share).toHaveBeenCalledWith({
        title: 'iPhone 13, 128 GB',
        text: 'iPhone 13, 128 GB for ₹35,000 on Bholtav',
        url: URL,
      });
    });
    expect(screen.queryByText('Link copied')).toBeNull();
  });

  it('saves and removes the listing (optimistic) and shows the saved state', async () => {
    const api = signedIn({
      'GET /v1/me/favorites/status': () => Response.json({ savedIds: [] }),
      [`PUT /v1/me/favorites/${PUBLIC_LISTING_ID}`]: () => new Response(null, { status: 204 }),
      [`DELETE /v1/me/favorites/${PUBLIC_LISTING_ID}`]: () => new Response(null, { status: 204 }),
      'POST /v1/me/recently-viewed': () => new Response(null, { status: 204 }),
    });
    renderActions(api.fetch);
    await waitFor(() => {
      expect(api.callsTo('GET', '/v1/me/favorites/status')).toHaveLength(1);
    });
    fireEvent.click(button('Save'));
    expect(await screen.findByText('Saved to your favourites.')).toBeTruthy();
    expect(button('Saved').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(button('Saved'));
    expect(await screen.findByText('Removed from your favourites.')).toBeTruthy();
    expect(api.callsTo('PUT', `/v1/me/favorites/${PUBLIC_LISTING_ID}`)).toHaveLength(1);
    expect(api.callsTo('DELETE', `/v1/me/favorites/${PUBLIC_LISTING_ID}`)).toHaveLength(1);
  });

  it('rolls back and explains when saving is refused', async () => {
    const api = signedIn({
      'GET /v1/me/favorites/status': () => Response.json({ savedIds: [] }),
      [`PUT /v1/me/favorites/${PUBLIC_LISTING_ID}`]: () => apiError(409, 'favorite.limit_reached'),
    });
    renderActions(api.fetch);
    await waitFor(() => {
      expect(api.callsTo('GET', '/v1/me/favorites/status')).toHaveLength(1);
    });
    fireEvent.click(button('Save'));
    expect(
      await screen.findByText('You can save up to 500 items. Remove some to save more.'),
    ).toBeTruthy();
    expect(button('Save').getAttribute('aria-pressed')).toBe('false');
  });

  it('records the view once for signed-in buyers, never for the seller', async () => {
    const buyer = signedIn({
      'POST /v1/me/recently-viewed': () => new Response(null, { status: 204 }),
    });
    const { unmount } = renderActions(buyer.fetch);
    await waitFor(() => {
      expect(buyer.callsTo('POST', '/v1/me/recently-viewed')).toHaveLength(1);
    });
    expect(buyer.callsTo('POST', '/v1/me/recently-viewed')[0]?.body).toEqual({
      listingId: PUBLIC_LISTING_ID,
    });
    unmount();

    const seller = signedIn({
      'POST /v1/me/recently-viewed': () => new Response(null, { status: 204 }),
    });
    renderActions(seller.fetch, { sellerId: makeUser().id });
    expect(await screen.findByText('This is your listing.')).toBeTruthy();
    expect(seller.callsTo('POST', '/v1/me/recently-viewed')).toHaveLength(0);
    expect(seller.callsTo('GET', '/v1/me/favorites/status')).toHaveLength(0);
  });
});
