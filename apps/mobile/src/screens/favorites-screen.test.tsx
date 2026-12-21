import { describe, expect, it, jest } from '@jest/globals';
import type { FavoritesPage, SavedListing } from '@bholtav/api-client';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { apiError, fakeApi, type FakeRoute, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { favorite, profile, savedListing, unavailableListing } from '@/test-utils/saved-fixtures';
import { FavoritesScreen } from './favorites-screen';

async function renderFavorites(routes: Record<string, FakeRoute>) {
  const api = fakeApi({ 'GET /v1/me/profile': () => Response.json(profile), ...routes });
  const services = createTestServices({ fetch: api.fetch });
  await services.manager.setSession(testSession());
  const onOpenListing = jest.fn<(listing: SavedListing) => void>();
  await renderApp(<FavoritesScreen onOpenListing={onOpenListing} />, { services });
  return { api, onOpenListing };
}

describe('FavoritesScreen', () => {
  it('lists saved items with price drops, and opens them', async () => {
    const dropped = savedListing(1);
    const page: FavoritesPage = {
      items: [favorite(dropped, { priceAtSavePaise: 4_000_000, priceDropped: true })],
      nextCursor: null,
    };
    const { onOpenListing } = await renderFavorites({
      'GET /v1/me/favorites': () => Response.json(page),
    });
    expect(await screen.findByText('Phone 1')).toBeTruthy();
    expect(screen.getByText('Price dropped from ₹40,000')).toBeTruthy();
    expect(screen.getByText('You have seen all your saved items.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: /Phone 1/ }));
    expect(onOpenListing).toHaveBeenCalledWith(dropped);
  });

  it('greys out items that are no longer available and removes them', async () => {
    const gone = unavailableListing(2);
    let items = [favorite(gone, { priceAtSavePaise: 1_000_000 })];
    const { api } = await renderFavorites({
      'GET /v1/me/favorites': () => Response.json({ items, nextCursor: null }),
      [`DELETE /v1/me/favorites/${gone.id}`]: () => {
        items = [];
        return new Response(null, { status: 204 });
      },
    });
    expect(await screen.findByText('No longer available')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Phone 2/ })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove: Phone 2' }));
    await waitFor(() => {
      expect(api.calls(`DELETE /v1/me/favorites/${gone.id}`)).toHaveLength(1);
    });
    expect(await screen.findByText('No saved items yet')).toBeTruthy();
  });

  it('shows an empty state', async () => {
    await renderFavorites({
      'GET /v1/me/favorites': () => Response.json({ items: [], nextCursor: null }),
    });
    expect(await screen.findByText('No saved items yet')).toBeTruthy();
  });

  it('offers a retry when the list cannot load', async () => {
    let fail = true;
    await renderFavorites({
      'GET /v1/me/favorites': () =>
        fail
          ? apiError(500, 'internal')
          : Response.json({ items: [favorite(savedListing(3))], nextCursor: null }),
    });
    const retry = await screen.findByRole('button', { name: 'Try again' });
    fail = false;
    await fireEvent.press(retry);
    expect(await screen.findByText('Phone 3')).toBeTruthy();
  });
});
