// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import {
  makeFavorite,
  makeRecentlyViewed,
  makeSavedListing,
  SAVED_LISTING_ID,
} from '@/test-utils/favorites';
import { renderWithProviders } from '@/test-utils/render';
import { FavoritesScreen } from './FavoritesScreen';
import { RecentlyViewedScreen } from './RecentlyViewedScreen';

const GONE_ID = '0193b3a0-7c1e-7d2a-9f00-00000000d102';

function signedIn(routes: Parameters<typeof fakeApi>[0]) {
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

describe('FavoritesScreen', () => {
  it('lists saved items with price drops and greys out unavailable ones', async () => {
    const api = signedIn({
      'GET /v1/me/favorites': () =>
        Response.json({
          items: [
            makeFavorite(),
            makeFavorite({
              listing: makeSavedListing({
                id: GONE_ID,
                title: 'Old sofa',
                status: 'unavailable',
                pricePaise: null,
                openToOffers: null,
                condition: null,
                coverPhoto: null,
                locality: null,
                publishedAt: null,
              }),
              priceDropped: false,
            }),
          ],
          nextCursor: null,
        }),
    });
    renderWithProviders(<FavoritesScreen />, { fetch: api.fetch });
    expect(await screen.findByRole('link', { name: 'iPhone 13, 128 GB' })).toBeTruthy();
    expect(screen.getByText('Price dropped from ₹35,000')).toBeTruthy();
    expect(screen.getByText('Old sofa')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Old sofa' })).toBeNull();
    expect(screen.getByText('No longer available')).toBeTruthy();
    expect(screen.getByText('You have seen all your saved items.')).toBeTruthy();
  });

  it('removes an item', async () => {
    const api = signedIn({
      'GET /v1/me/favorites': () => Response.json({ items: [makeFavorite()], nextCursor: null }),
      [`DELETE /v1/me/favorites/${SAVED_LISTING_ID}`]: () => new Response(null, { status: 204 }),
    });
    renderWithProviders(<FavoritesScreen />, { fetch: api.fetch });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Remove iPhone 13, 128 GB from favourites' }),
    );
    expect(await screen.findByText('No saved items yet')).toBeTruthy();
    expect(api.callsTo('DELETE', `/v1/me/favorites/${SAVED_LISTING_ID}`)).toHaveLength(1);
  });

  it('shows the empty state', async () => {
    const api = signedIn({
      'GET /v1/me/favorites': () => Response.json({ items: [], nextCursor: null }),
    });
    renderWithProviders(<FavoritesScreen />, { fetch: api.fetch });
    expect(await screen.findByText('No saved items yet')).toBeTruthy();
  });
});

describe('RecentlyViewedScreen', () => {
  it('lists viewed items and clears them after confirming', async () => {
    const api = signedIn({
      'GET /v1/me/recently-viewed': () => Response.json({ items: [makeRecentlyViewed()] }),
      'DELETE /v1/me/recently-viewed': () => new Response(null, { status: 204 }),
    });
    renderWithProviders(<RecentlyViewedScreen />, { fetch: api.fetch });
    expect(await screen.findByRole('link', { name: 'iPhone 13, 128 GB' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Clear' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
    expect(await screen.findByText('Recently viewed items cleared.')).toBeTruthy();
    expect(api.callsTo('DELETE', '/v1/me/recently-viewed')).toHaveLength(1);
    expect(screen.getByText('Nothing viewed yet')).toBeTruthy();
  });

  it('shows an error with retry', async () => {
    const api = signedIn({ 'GET /v1/me/recently-viewed': () => apiError(500, 'internal') });
    renderWithProviders(<RecentlyViewedScreen />, { fetch: api.fetch });
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    await waitFor(() => {
      expect(api.callsTo('GET', '/v1/me/recently-viewed')).toHaveLength(1);
    });
  });
});
