// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CONVERSATION_ID,
  fakeRealtime,
  makeChatMessage,
  makeConversation,
  ME,
  OTHER,
  OTHER_CONVERSATION_ID,
} from '@/test-utils/chat';
import { apiError, fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import { ChatsScreen } from './ChatsScreen';

function signedIn(routes: Parameters<typeof fakeApi>[0]) {
  return fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession()),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    ...routes,
  });
}

const second = makeConversation({
  id: OTHER_CONVERSATION_ID,
  role: 'seller',
  listing: {
    id: '0193b3a0-7c1e-7d2a-9f00-00000000d002',
    title: 'Wooden study table',
    pricePaise: 450_000,
    status: 'unavailable',
    coverThumbUrl: null,
  },
  otherUser: { id: '0193b3a0-7c1e-7d2a-9f00-00000000e002', displayName: null, avatarUrl: null },
  lastMessage: {
    type: 'image',
    preview: null,
    senderId: ME,
    createdAt: '2026-12-21T10:00:00.000Z',
  },
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ChatsScreen', () => {
  it('lists chats with the other member, item, preview and unread count', async () => {
    const api = signedIn({
      'GET /v1/conversations': () =>
        Response.json({ items: [makeConversation({ unreadCount: 2 }), second], nextCursor: null }),
    });
    renderWithProviders(<ChatsScreen />, { fetch: api.fetch });
    const first = await screen.findByRole('link', { name: 'Ravi, 2 unread' });
    expect(first.getAttribute('href')).toBe(`/chats/${CONVERSATION_ID}`);
    expect(within(first).getByText('Is it still available?')).toBeTruthy();
    expect(within(first).getByText('iPhone 13, 128 GB')).toBeTruthy();
    expect(within(first).getByText('2')).toBeTruthy();
    expect(screen.getByText('Deleted user')).toBeTruthy();
    expect(screen.getByText('You: Photo')).toBeTruthy();
    expect(screen.getByText('Wooden study table · No longer available')).toBeTruthy();
    expect(screen.getByText('You have seen all your chats.')).toBeTruthy();
  });

  it('shows the empty state', async () => {
    const api = signedIn({
      'GET /v1/conversations': () => Response.json({ items: [], nextCursor: null }),
    });
    renderWithProviders(<ChatsScreen />, { fetch: api.fetch });
    expect(await screen.findByText('No chats yet')).toBeTruthy();
  });

  it('shows an error with a retry', async () => {
    let fail = true;
    const api = signedIn({
      'GET /v1/conversations': () =>
        fail
          ? apiError(500, 'common.error.unexpected')
          : Response.json({ items: [makeConversation()], nextCursor: null }),
    });
    renderWithProviders(<ChatsScreen />, { fetch: api.fetch });
    const retry = await screen.findByRole('button', { name: 'Try again' });
    fail = false;
    retry.click();
    expect(await screen.findByRole('link', { name: /Ravi/ })).toBeTruthy();
  });

  it('moves a chat to the top with a live message and clears it when read elsewhere', async () => {
    const realtime = fakeRealtime();
    const api = signedIn({
      'GET /v1/conversations': () =>
        Response.json({
          // Newest message first, as the API returns them.
          items: [
            second,
            makeConversation({
              lastMessage: {
                type: 'text',
                preview: 'Hello',
                senderId: OTHER,
                createdAt: '2026-12-20T10:00:00.000Z',
              },
            }),
          ],
          nextCursor: null,
        }),
    });
    renderWithProviders(<ChatsScreen />, { fetch: api.fetch, realtime: realtime.factory });
    await screen.findByRole('link', { name: /Ravi/ });
    await waitFor(() => {
      expect(realtime.sockets).toHaveLength(1);
    });
    let links = screen.getAllByRole('link');
    expect(links[0]?.getAttribute('href')).toBe(`/chats/${OTHER_CONVERSATION_ID}`);

    realtime.message({
      conversationId: CONVERSATION_ID,
      message: makeChatMessage({ text: 'Can you do ₹30,000?', createdAt: '2026-12-22T10:00:00Z' }),
    });
    links = screen.getAllByRole('link');
    expect(links[0]?.getAttribute('href')).toBe(`/chats/${CONVERSATION_ID}`);
    expect(screen.getByRole('link', { name: 'Ravi, 1 unread' })).toBeTruthy();
    expect(screen.getByText('Can you do ₹30,000?')).toBeTruthy();

    realtime.read({
      conversationId: CONVERSATION_ID,
      readerId: ME,
      readAt: '2026-12-22T10:01:00.000Z',
    });
    const read = screen.getByRole('link', { name: /Ravi/ });
    expect(read.getAttribute('aria-label')).toBeNull();
  });

  it('fetches a chat it does not show yet when a message arrives', async () => {
    const realtime = fakeRealtime();
    const api = signedIn({
      'GET /v1/conversations': () => Response.json({ items: [], nextCursor: null }),
      [`GET /v1/conversations/${CONVERSATION_ID}`]: () =>
        Response.json(makeConversation({ unreadCount: 1 })),
    });
    renderWithProviders(<ChatsScreen />, { fetch: api.fetch, realtime: realtime.factory });
    await screen.findByText('No chats yet');
    await waitFor(() => {
      expect(realtime.sockets).toHaveLength(1);
    });
    realtime.message({ conversationId: CONVERSATION_ID, message: makeChatMessage() });
    expect(await screen.findByRole('link', { name: 'Ravi, 1 unread' })).toBeTruthy();
  });
});
