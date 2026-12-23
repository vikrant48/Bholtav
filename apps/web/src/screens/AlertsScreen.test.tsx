// @vitest-environment jsdom
import type { Notification } from '@bholtav/api-client';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONVERSATION_ID, fakeRealtime } from '@/test-utils/chat';
import { fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { makePriceDropAlert, SAVED_LISTING_ID } from '@/test-utils/favorites';
import { renderWithProviders } from '@/test-utils/render';
import { AlertsScreen } from './AlertsScreen';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => window.location.pathname,
}));

const NEGOTIATION_ID = '0193b3a0-7c1e-7d2a-9f00-00000000e001';

const offerReceived: Notification = {
  id: '0193b3a0-7c1e-7d2a-9f00-00000000a101',
  readAt: null,
  createdAt: '2026-12-22T09:00:00.000Z',
  type: 'offer.received',
  data: {
    negotiationId: NEGOTIATION_ID,
    conversationId: CONVERSATION_ID,
    listingId: SAVED_LISTING_ID,
    listingTitle: 'iPhone 13',
    role: 'seller',
    minPaise: 2_800_000,
    maxPaise: 3_000_000,
  },
};

const orderUpdated: Notification = {
  id: '0193b3a0-7c1e-7d2a-9f00-00000000a102',
  readAt: '2026-12-22T08:30:00.000Z',
  createdAt: '2026-12-22T08:00:00.000Z',
  type: 'order.updated',
  data: {
    orderId: '0193b3a0-7c1e-7d2a-9f00-00000000e101',
    listingId: SAVED_LISTING_ID,
    listingTitle: 'Study table',
    status: 'paid',
    event: 'paid',
    role: 'seller',
  },
};

function signedIn(routes: Parameters<typeof fakeApi>[0]) {
  return fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession()),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    'GET /v1/me/notifications/unread-count': () => Response.json({ unreadCount: 1 }),
    'POST /v1/me/notifications/read': () => new Response(null, { status: 204 }),
    ...routes,
  });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AlertsScreen (Step 16 types)', () => {
  it('renders offer and order alerts and opens the chat of an offer', async () => {
    const api = signedIn({
      'GET /v1/me/notifications': () =>
        Response.json({ items: [offerReceived, orderUpdated], nextCursor: null, unreadCount: 1 }),
    });
    renderWithProviders(<AlertsScreen />, { fetch: api.fetch });
    const offer = await screen.findByText('New offer on iPhone 13: ₹28,000 – ₹30,000');
    expect(
      screen.getByText('The buyer paid for Study table. Hand it over and mark it as handed over.'),
    ).toBeTruthy();

    fireEvent.click(offer);
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(`/chats/${CONVERSATION_ID}`);
    });
    expect(api.callsTo('POST', '/v1/me/notifications/read')[0]?.body).toEqual({
      ids: [offerReceived.id],
    });
  });

  it('adds a new alert live when the realtime service announces it', async () => {
    const realtime = fakeRealtime();
    let items: Notification[] = [makePriceDropAlert()];
    const api = signedIn({
      'GET /v1/me/notifications': () =>
        Response.json({ items, nextCursor: null, unreadCount: items.length }),
    });
    renderWithProviders(<AlertsScreen />, { fetch: api.fetch, realtime: realtime.factory });
    await screen.findByText('iPhone 13, 128 GB is now ₹32,000 (was ₹35,000)');
    await waitFor(() => {
      expect(realtime.sockets).toHaveLength(1);
    });

    items = [offerReceived, makePriceDropAlert()];
    realtime.notificationCreated({ unreadCount: 2 });
    expect(await screen.findByText('New offer on iPhone 13: ₹28,000 – ₹30,000')).toBeTruthy();
    expect(screen.getByText('2 unread')).toBeTruthy();
  });
});
