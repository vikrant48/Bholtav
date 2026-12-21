import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { RecentlyViewedItem, SavedListing } from '@bholtav/api-client';
import { fireEvent, screen } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';
import { fakeApi, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { profile, savedListing } from '@/test-utils/saved-fixtures';
import { RecentlyViewedScreen } from './recently-viewed-screen';

async function renderRecent(initial: RecentlyViewedItem[]) {
  let items = initial;
  const api = fakeApi({
    'GET /v1/me/profile': () => Response.json(profile),
    'GET /v1/me/recently-viewed': () => Response.json({ items }),
    'DELETE /v1/me/recently-viewed': () => {
      items = [];
      return new Response(null, { status: 204 });
    },
  });
  const services = createTestServices({ fetch: api.fetch });
  await services.manager.setSession(testSession());
  const onOpenListing = jest.fn<(listing: SavedListing) => void>();
  await renderApp(<RecentlyViewedScreen onOpenListing={onOpenListing} />, { services });
  return { api, onOpenListing };
}

describe('RecentlyViewedScreen', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('lists recently viewed items and opens one', async () => {
    const listing = savedListing(1, { status: 'sold' });
    const { onOpenListing } = await renderRecent([
      { listing, viewedAt: '2026-12-20T09:00:00.000Z' },
    ]);
    expect(await screen.findByText('Phone 1')).toBeTruthy();
    expect(screen.getByText('Sold')).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: /Phone 1/ }));
    expect(onOpenListing).toHaveBeenCalledWith(listing);
  });

  it('clears the list after a confirmation', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { api } = await renderRecent([
      { listing: savedListing(1), viewedAt: '2026-12-20T09:00:00.000Z' },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Clear' }));
    expect(api.calls('DELETE /v1/me/recently-viewed')).toHaveLength(0);
    const buttons: AlertButton[] = alert.mock.calls[0]?.[2] ?? [];
    buttons.find((button) => button.style === 'destructive')?.onPress?.();
    expect(await screen.findByText('Recently viewed items cleared.')).toBeTruthy();
    expect(api.calls('DELETE /v1/me/recently-viewed')).toHaveLength(1);
    expect(screen.getByText('Nothing viewed yet')).toBeTruthy();
  });
});
