import { describe, expect, it, jest } from '@jest/globals';
import type { Conversation } from '@bholtav/api-client';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import {
  conversation,
  fakeChatSocket,
  OTHER_ID,
  textMessage,
  VIEWER_ID,
} from '@/test-utils/chat-fixtures';
import { fakeApi, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { profile } from '@/test-utils/saved-fixtures';
import { ChatsScreen } from './chats-screen';

async function renderChats(items: Conversation[], options: { nextCursor?: string | null } = {}) {
  const api = fakeApi({
    'GET /v1/me/profile': () => Response.json(profile),
    'GET /v1/conversations': (_body, request) => {
      const cursor = new URL(request.url).searchParams.get('cursor');
      return cursor === null
        ? Response.json({ items, nextCursor: options.nextCursor ?? null })
        : Response.json({ items: [conversation(9)], nextCursor: null });
    },
    'GET /v1/conversations/unread-count': () => Response.json({ unreadCount: 0 }),
  });
  const socket = fakeChatSocket();
  const services = createTestServices({ fetch: api.fetch, chatSocket: socket.factory });
  await services.manager.setSession(testSession());
  const onOpenChat = jest.fn<(id: string) => void>();
  await renderApp(<ChatsScreen onOpenChat={onOpenChat} />, { services });
  return { api, socket, onOpenChat };
}

describe('ChatsScreen', () => {
  it('lists chats with the item, the other member, the last message and unread counts', async () => {
    const mine = conversation(1, {
      unreadCount: 2,
      lastMessage: {
        type: 'image',
        preview: null,
        senderId: OTHER_ID,
        createdAt: '2026-12-20T09:00:00.000Z',
      },
    });
    const deleted = conversation(2, {
      otherUser: { id: OTHER_ID, displayName: null, avatarUrl: null },
      lastMessage: {
        type: 'text',
        preview: 'See you at 5',
        senderId: VIEWER_ID,
        createdAt: '2026-12-19T09:00:00.000Z',
      },
    });
    await renderChats([mine, deleted]);
    const first = await screen.findByTestId(`conversation-${mine.id}`);
    expect(within(first).getByText('Ravi')).toBeTruthy();
    expect(within(first).getByText('Phone 1')).toBeTruthy();
    expect(within(first).getByText('Photo')).toBeTruthy();
    expect(within(first).getByText('2')).toBeTruthy();
    const second = screen.getByTestId(`conversation-${deleted.id}`);
    expect(within(second).getByText('Deleted user')).toBeTruthy();
    expect(within(second).getByText('You: See you at 5')).toBeTruthy();
    expect(screen.getByText('You have seen all your chats.')).toBeTruthy();
  });

  it('opens a chat', async () => {
    const chat = conversation(1);
    const { onOpenChat } = await renderChats([chat]);
    await fireEvent.press(await screen.findByTestId(`conversation-${chat.id}`));
    expect(onOpenChat).toHaveBeenCalledWith(chat.id);
  });

  it('shows an empty state', async () => {
    await renderChats([]);
    expect(await screen.findByText('No chats yet')).toBeTruthy();
  });

  it('loads more chats', async () => {
    const { api } = await renderChats([conversation(1)], { nextCursor: 'next' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByTestId(`conversation-${conversation(9).id}`)).toBeTruthy();
    expect(api.calls('GET /v1/conversations')).toHaveLength(2);
  });

  it('moves a chat to the top with one more unread when a message arrives live', async () => {
    const older = conversation(1);
    const newer = conversation(2, {
      lastMessage: {
        type: 'text',
        preview: 'Newer',
        senderId: OTHER_ID,
        createdAt: '2026-12-20T09:30:00.000Z',
      },
    });
    const { socket } = await renderChats([newer, older]);
    await screen.findByTestId(`conversation-${older.id}`);
    await act(() => {
      socket.open();
    });
    expect(screen.queryByTestId('chat-connection')).toBeNull();
    const message = textMessage(60, { conversationId: older.id, text: 'Is it still available?' });
    await act(() => {
      socket.message({ conversationId: older.id, message });
    });
    await waitFor(() => {
      const rows = screen.getAllByTestId(/^conversation-/);
      expect(rows[0]?.props.testID).toBe(`conversation-${older.id}`);
    });
    const row = screen.getByTestId(`conversation-${older.id}`);
    expect(within(row).getByText('Is it still available?')).toBeTruthy();
    expect(within(row).getByText('1')).toBeTruthy();
  });

  it('shows the connection state while the realtime connection is down', async () => {
    const { socket } = await renderChats([conversation(1)]);
    expect(await screen.findByText('Connecting…')).toBeTruthy();
    await act(() => {
      socket.open();
    });
    expect(screen.queryByText('Connecting…')).toBeNull();
    await act(() => {
      socket.close('transport close');
    });
    expect(screen.getByText('Reconnecting…')).toBeTruthy();
  });
});
