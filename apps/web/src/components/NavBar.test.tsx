// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALERTS_CHANGED_EVENT } from '@/lib/alerts/alerts';
import { CHATS_CHANGED_EVENT } from '@/lib/chat/chat';
import { CONVERSATION_ID, fakeRealtime, makeChatMessage } from '@/test-utils/chat';
import { apiError, fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import { NavBar } from './NavBar';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('NavBar', () => {
  it('has no Alerts tab while signed out', async () => {
    const api = fakeApi({ 'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid') });
    renderWithProviders(<NavBar pathname="/" />, { fetch: api.fetch });
    await waitFor(() => {
      expect(api.callsTo('POST', '/v1/auth/refresh')).toHaveLength(1);
    });
    expect(screen.getAllByRole('link')).toHaveLength(5);
    expect(screen.queryByRole('link', { name: /Alerts/ })).toBeNull();
    expect(api.callsTo('GET', '/v1/me/notifications/unread-count')).toHaveLength(0);
  });

  it('shows the unread count and refreshes it after alerts were read', async () => {
    let unread = 3;
    const api = fakeApi({
      'POST /v1/auth/refresh': () => Response.json(makeSession()),
      'GET /v1/me/profile': () => Response.json(makeProfile()),
      'GET /v1/me/notifications/unread-count': () => Response.json({ unreadCount: unread }),
    });
    renderWithProviders(<NavBar pathname="/alerts" />, { fetch: api.fetch });
    const link = await screen.findByRole('link', { name: 'Alerts, 3 unread' });
    expect(link.getAttribute('href')).toBe('/alerts');
    expect(link.getAttribute('aria-current')).toBe('page');

    unread = 0;
    window.dispatchEvent(new Event(ALERTS_CHANGED_EVENT));
    expect(await screen.findByRole('link', { name: 'Alerts' })).toBeTruthy();
  });

  it('shows unread chat messages on the Chats tab and follows live messages', async () => {
    let unread = 2;
    const realtime = fakeRealtime();
    const api = fakeApi({
      'POST /v1/auth/refresh': () => Response.json(makeSession()),
      'GET /v1/me/profile': () => Response.json(makeProfile()),
      'GET /v1/conversations/unread-count': () => Response.json({ unreadCount: unread }),
    });
    renderWithProviders(<NavBar pathname="/" />, { fetch: api.fetch, realtime: realtime.factory });
    const link = await screen.findByRole('link', { name: 'Chats, 2 unread' });
    expect(link.getAttribute('href')).toBe('/chats');
    await waitFor(() => {
      expect(realtime.sockets).toHaveLength(1);
    });

    unread = 3;
    realtime.message({ conversationId: CONVERSATION_ID, message: makeChatMessage() });
    expect(await screen.findByRole('link', { name: 'Chats, 3 unread' })).toBeTruthy();

    unread = 0;
    window.dispatchEvent(new Event(CHATS_CHANGED_EVENT));
    expect(await screen.findByRole('link', { name: 'Chats' })).toBeTruthy();
  });
});
