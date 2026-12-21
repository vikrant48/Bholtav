import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { MyProfile, PublicListing } from '@bholtav/api-client';
import { findCity } from '@bholtav/validation';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Share } from 'react-native';
import type { LocationChoice } from '@/lib/buy/buyer-location';
import { PUBLIC_LISTING_ID, publicListing, SELLER_ID } from '@/test-utils/buy-fixtures';
import { apiError, fakeApi, type FakeRoute, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { CATEGORY_ID, categoryDetail } from '@/test-utils/sell-fixtures';
import { ProductScreen, productIdFromSegment } from './product-screen';

jest.mock('react-native-maps', () => ({
  __esModule: true,
  default: () => null,
  Circle: () => null,
}));
jest.mock('expo-video', () => ({ useVideoPlayer: jest.fn(), VideoView: () => null }));

const SITE_URL = 'https://bholtav.test';
const SEGMENT = `iphone-13-128-gb-${PUBLIC_LISTING_ID}`;

const profile: MyProfile = {
  displayName: 'Asha',
  avatar: null,
  defaultLocation: null,
  defaultLocality: null,
  preferredLanguage: 'en',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

async function renderProduct(options: {
  listing?: PublicListing;
  route?: FakeRoute;
  segment?: string;
  viewerId?: string;
  buyerLocation?: LocationChoice;
  routes?: Record<string, FakeRoute>;
}) {
  const queries: URLSearchParams[] = [];
  const api = fakeApi({
    'GET /v1/me/profile': () => Response.json(profile),
    [`GET /v1/categories/${CATEGORY_ID}`]: () => Response.json(categoryDetail),
    [`GET /v1/listings/${PUBLIC_LISTING_ID}`]:
      options.route ??
      ((_body, request) => {
        queries.push(new URL(request.url).searchParams);
        return Response.json(options.listing ?? publicListing());
      }),
    ...options.routes,
  });
  const services = createTestServices({ fetch: api.fetch });
  await services.manager.setSession(
    testSession(options.viewerId === undefined ? {} : { id: options.viewerId }),
  );
  const callbacks = {
    onBack: jest.fn<() => void>(),
    onManageListing: jest.fn<() => void>(),
    onSignIn: jest.fn<() => void>(),
  };
  await renderApp(
    <ProductScreen segment={options.segment ?? SEGMENT} siteUrl={SITE_URL} {...callbacks} />,
    {
      services,
      ...(options.buyerLocation === undefined ? {} : { buyerLocation: options.buyerLocation }),
    },
  );
  return { api, queries, ...callbacks };
}

describe('productIdFromSegment', () => {
  it('reads "<slug>-<id>" and a bare ID', () => {
    expect(productIdFromSegment(SEGMENT)).toBe(PUBLIC_LISTING_ID);
    expect(productIdFromSegment(PUBLIC_LISTING_ID.toUpperCase())).toBe(PUBLIC_LISTING_ID);
    expect(productIdFromSegment('not-a-listing')).toBeNull();
    expect(productIdFromSegment(undefined)).toBeNull();
  });
});

describe('ProductScreen', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows the listing: photos, price, details, approximate area and seller', async () => {
    const { queries } = await renderProduct({ buyerLocation: { kind: 'city', slug: 'bengaluru' } });
    expect(await screen.findByText('iPhone 13, 128 GB')).toBeTruthy();
    expect(screen.getByText('₹35,000')).toBeTruthy();
    expect(screen.getByText('Photo 1 of 3')).toBeTruthy();
    expect(await screen.findByText('Apple')).toBeTruthy();
    expect(screen.getByText('4 GB')).toBeTruthy();
    expect(screen.getByText('2023')).toBeTruthy();
    expect(screen.getByText('Upgraded to a new phone')).toBeTruthy();
    expect(screen.getByText(/Koramangala, Bengaluru · 3.2 km from you/)).toBeTruthy();
    expect(screen.getByText(/The exact place is never shown/)).toBeTruthy();
    expect(screen.getByTestId('approx-area-map')).toBeTruthy();
    expect(screen.getByText('Ravi')).toBeTruthy();
    expect(screen.getByText(/Verified phone/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Video of the item' })).toBeTruthy();

    const bengaluru = findCity('bengaluru');
    expect(queries[0]?.get('lat')).toBe(String(bengaluru?.lat));
    expect(queries[0]?.get('lng')).toBe(String(bengaluru?.lng));
  });

  it('shows "coming soon" for actions that arrive in later steps', async () => {
    await renderProduct({});
    await fireEvent.press(await screen.findByRole('button', { name: 'Make an offer' }));
    expect(
      screen.getByText('Coming soon. This will be available in an upcoming update.'),
    ).toBeTruthy();
    for (const name of ['Buy now', 'Chat', 'Report']) {
      expect(screen.getByRole('button', { name })).toBeEnabled();
    }
  });

  it('saves to favourites and removes again', async () => {
    let saved: string[] = [];
    const { api } = await renderProduct({
      routes: {
        'GET /v1/me/favorites/status': () => Response.json({ savedIds: saved }),
        [`PUT /v1/me/favorites/${PUBLIC_LISTING_ID}`]: () => {
          saved = [PUBLIC_LISTING_ID];
          return new Response(null, { status: 204 });
        },
        [`DELETE /v1/me/favorites/${PUBLIC_LISTING_ID}`]: () => {
          saved = [];
          return new Response(null, { status: 204 });
        },
      },
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved to your favourites.')).toBeTruthy();
    expect(api.calls(`PUT /v1/me/favorites/${PUBLIC_LISTING_ID}`)).toHaveLength(1);
    await fireEvent.press(await screen.findByRole('button', { name: 'Saved' }));
    expect(await screen.findByText('Removed from your favourites.')).toBeTruthy();
    expect(api.calls(`DELETE /v1/me/favorites/${PUBLIC_LISTING_ID}`)).toHaveLength(1);
  });

  it('puts the heart back and explains when saving fails', async () => {
    await renderProduct({
      routes: {
        'GET /v1/me/favorites/status': () => Response.json({ savedIds: [] }),
        [`PUT /v1/me/favorites/${PUBLIC_LISTING_ID}`]: () =>
          apiError(409, 'favorite.limit_reached'),
      },
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/You can save up to 500 items/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  });

  it('records a view once, but not of the seller’s own listing', async () => {
    const record = (): Response => new Response(null, { status: 204 });
    const { api } = await renderProduct({ routes: { 'POST /v1/me/recently-viewed': record } });
    await screen.findByText('iPhone 13, 128 GB');
    await waitFor(() => {
      expect(api.calls('POST /v1/me/recently-viewed')).toHaveLength(1);
    });
    expect(api.calls('POST /v1/me/recently-viewed')[0]?.body).toEqual({
      listingId: PUBLIC_LISTING_ID,
    });

    const own = await renderProduct({
      viewerId: SELLER_ID,
      routes: { 'POST /v1/me/recently-viewed': record },
    });
    await screen.findAllByText('This is your listing.');
    expect(own.api.calls('POST /v1/me/recently-viewed')).toHaveLength(0);
  });

  it('shares the website link of the listing', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    await renderProduct({});
    await fireEvent.press(await screen.findByRole('button', { name: 'Share' }));
    expect(share).toHaveBeenCalledTimes(1);
    const content = JSON.stringify(share.mock.calls[0]?.[0]);
    expect(content).toContain(`${SITE_URL}/item/iphone-13-128-gb-${PUBLIC_LISTING_ID}`);
    expect(content).toContain('iPhone 13, 128 GB for ₹35,000 on Bholtav');
  });

  it('replaces buyer actions on the seller’s own listing', async () => {
    const { onManageListing } = await renderProduct({ viewerId: SELLER_ID });
    expect(await screen.findByText('This is your listing.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Make an offer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Share' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Manage in My listings' }));
    expect(onManageListing).toHaveBeenCalled();
  });

  it('turns Buy now off while the item is reserved', async () => {
    await renderProduct({ listing: publicListing({ status: 'reserved' }) });
    expect(
      await screen.findByText('Reserved for another buyer right now. You can still make an offer.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Buy now' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Make an offer' })).toBeEnabled();
  });

  it('turns offers, Buy now and Chat off once sold', async () => {
    await renderProduct({ listing: publicListing({ status: 'sold' }) });
    expect(await screen.findByText('This item has been sold.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Make an offer' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Buy now' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Chat' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('says when the listing is not available', async () => {
    const { onBack } = await renderProduct({
      route: () => apiError(404, 'listing.not_found'),
    });
    expect(await screen.findByText('This listing is not available.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('does not ask the API for a link without a listing ID', async () => {
    const { api } = await renderProduct({ segment: 'just-a-title' });
    expect(screen.getByText('This listing is not available.')).toBeTruthy();
    expect(api.requests.filter((request) => request.path.startsWith('/v1/listings'))).toEqual([]);
  });
});
