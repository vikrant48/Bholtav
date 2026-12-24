import { describe, expect, it, jest } from '@jest/globals';
import type { Notification } from '@bholtav/api-client';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { fakeApi, type FakeRoute, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import {
  newMatchesAlert,
  offerReceivedAlert,
  priceDropAlert,
  profile,
  savedListing,
  savedSearch,
} from '@/test-utils/saved-fixtures';
import { uuid } from '@/test-utils/sell-fixtures';
import { AlertsScreen } from './alerts-screen';

const SEARCH = savedSearch(1, { name: 'Phones' });
const LISTING = savedListing(1, { title: 'iPhone 13' });
const MATCHES = newMatchesAlert(1, SEARCH, 3);
const DROP = priceDropAlert(1, LISTING);
const OFFER = offerReceivedAlert(1, LISTING);

async function renderAlerts(options: {
  items?: Notification[];
  unreadCount?: number;
  routes?: Record<string, FakeRoute>;
}) {
  const api = fakeApi({
    'GET /v1/me/profile': () => Response.json(profile),
    'GET /v1/me/saved-searches': () => Response.json({ items: [SEARCH] }),
    'GET /v1/me/notifications': () =>
      Response.json({
        items: options.items ?? [MATCHES, DROP],
        nextCursor: null,
        unreadCount: options.unreadCount ?? 2,
      }),
    'POST /v1/me/notifications/read': () => new Response(null, { status: 204 }),
    [`POST /v1/me/saved-searches/${SEARCH.id}/seen`]: () => new Response(null, { status: 204 }),
    ...options.routes,
  });
  const services = createTestServices({ fetch: api.fetch });
  await services.manager.setSession(testSession());
  const onOpenSearch = jest.fn<(params: Record<string, string>) => void>();
  const onOpenListing = jest.fn<(listing: { id: string; title: string }) => void>();
  const onOpenChat = jest.fn<(conversationId: string) => void>();
  const onOpenOrder = jest.fn<(orderId: string) => void>();
  await renderApp(
    <AlertsScreen
      onOpenSearch={onOpenSearch}
      onOpenListing={onOpenListing}
      onOpenChat={onOpenChat}
      onOpenOrder={onOpenOrder}
      onOpenMyListings={jest.fn<() => void>()}
      onOpenPayout={jest.fn<() => void>()}
    />,
    { services },
  );
  return { api, onOpenSearch, onOpenListing, onOpenChat, onOpenOrder };
}

describe('AlertsScreen', () => {
  it('renders alerts from their type and data', async () => {
    await renderAlerts({});
    expect(await screen.findByText('3 new items for “Phones”')).toBeTruthy();
    expect(screen.getByText('iPhone 13 is now ₹30,000 (was ₹35,000)')).toBeTruthy();
    expect(screen.getByText('2 unread')).toBeTruthy();
  });

  it('opens the saved search of a new-items alert and marks it read', async () => {
    const { api, onOpenSearch } = await renderAlerts({});
    await fireEvent.press(await screen.findByRole('link', { name: /3 new items for “Phones”/ }));
    await waitFor(() => {
      expect(onOpenSearch).toHaveBeenCalledWith(SEARCH.params);
    });
    expect(api.calls('POST /v1/me/notifications/read')[0]?.body).toEqual({ ids: [MATCHES.id] });
    await waitFor(() => {
      expect(api.calls(`POST /v1/me/saved-searches/${SEARCH.id}/seen`)).toHaveLength(1);
    });
  });

  it('opens the item of a price-drop alert', async () => {
    const { onOpenListing } = await renderAlerts({});
    await fireEvent.press(await screen.findByRole('link', { name: /iPhone 13 is now/ }));
    expect(onOpenListing).toHaveBeenCalledWith({ id: LISTING.id, title: 'iPhone 13' });
  });

  it('renders an offer alert and opens its chat', async () => {
    const { api, onOpenChat } = await renderAlerts({ items: [OFFER], unreadCount: 1 });
    await fireEvent.press(
      await screen.findByRole('link', { name: /New offer on iPhone 13: ₹20,000 – ₹25,000/ }),
    );
    expect(onOpenChat).toHaveBeenCalledWith(uuid(861));
    expect(api.calls('POST /v1/me/notifications/read')[0]?.body).toEqual({ ids: [OFFER.id] });
  });

  it('marks all as read', async () => {
    const { api } = await renderAlerts({});
    await fireEvent.press(await screen.findByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => {
      expect(api.calls('POST /v1/me/notifications/read')[0]?.body).toEqual({ all: true });
    });
  });

  it('shows an empty state', async () => {
    await renderAlerts({ items: [], unreadCount: 0 });
    expect(await screen.findByText('No alerts yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark all as read' })).toBeNull();
  });
});
