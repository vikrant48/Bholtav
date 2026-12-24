// Test helpers only: chats, messages and a fake realtime connection.
import { jest } from '@jest/globals';
import type { ChatMessage, Conversation } from '@bholtav/api-client';
import type {
  ChatMessageEvent,
  ChatReadEvent,
  ChatTypingEvent,
  NotificationCreatedEvent,
  OfferUpdatedEvent,
  RealtimeAck,
} from '@bholtav/validation';
import type {
  ChatSocket,
  ChatSocketFactory,
  ChatSocketHandlers,
  ChatSocketOptions,
} from '@/lib/chat/chat-socket';
import { testUser } from './fake-api';
import { uuid } from './sell-fixtures';

export const VIEWER_ID = testUser().id;
export const OTHER_ID = uuid(901);
export const CHAT_LISTING_ID = uuid(650);

export function conversation(n: number, overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: uuid(800 + n),
    role: 'buyer',
    listing: {
      id: CHAT_LISTING_ID,
      title: `Phone ${String(n)}`,
      pricePaise: 3_500_000,
      status: 'active',
      coverThumbUrl: `https://cdn.test/chat-${String(n)}.webp`,
    },
    otherUser: { id: OTHER_ID, displayName: 'Ravi', avatarUrl: null },
    lastMessage: {
      type: 'text',
      preview: `Hello ${String(n)}`,
      senderId: OTHER_ID,
      createdAt: '2026-12-20T09:00:00.000Z',
    },
    unreadCount: 0,
    otherLastReadAt: null,
    dealAccepted: false,
    blocked: false,
    createdAt: '2026-12-19T09:00:00.000Z',
    ...overrides,
  };
}

/** A text message; `n` makes the ID unique and the time later (one minute per n). */
export function textMessage(
  n: number,
  overrides: Partial<ChatMessage> & { conversationId: string },
): ChatMessage {
  return {
    id: uuid(1000 + n),
    senderId: OTHER_ID,
    type: 'text',
    text: `Message ${String(n)}`,
    image: null,
    offer: null,
    system: null,
    createdAt: new Date(Date.parse('2026-12-20T09:00:00.000Z') + n * 60_000).toISOString(),
    ...overrides,
  };
}

/** A fake realtime connection: tests trigger server events and read what the app sent. */
export interface FakeChatSocket {
  factory: ChatSocketFactory;
  /** The handlers of the last connection the app opened. */
  handlers: () => ChatSocketHandlers;
  options: () => ChatSocketOptions;
  connectCalls: () => number;
  typingSent: { conversationId: string; isTyping: boolean }[];
  /** Server side: accept the connection. */
  open: () => void;
  close: (reason: string) => void;
  refuse: (code: string | null, willRetry: boolean) => void;
  message: (event: ChatMessageEvent) => void;
  read: (event: ChatReadEvent) => void;
  typing: (event: ChatTypingEvent) => void;
  offerUpdated: (event: OfferUpdatedEvent) => void;
  notificationCreated: (event: NotificationCreatedEvent) => void;
}

export function fakeChatSocket(): FakeChatSocket {
  let current: ChatSocketOptions | null = null;
  let connected = false;
  let connects = 0;
  const typingSent: { conversationId: string; isTyping: boolean }[] = [];
  const need = (): ChatSocketOptions => {
    if (current === null) throw new Error('No realtime connection was opened');
    return current;
  };
  const factory = jest.fn<ChatSocketFactory>((options): ChatSocket => {
    current = options;
    return {
      get connected() {
        return connected;
      },
      connect: () => {
        connects += 1;
      },
      disconnect: () => {
        connected = false;
      },
      emitTyping: (payload) => {
        typingSent.push(payload);
        return Promise.resolve<RealtimeAck>({ ok: true });
      },
    };
  });
  return {
    factory,
    handlers: () => need().handlers,
    options: () => need(),
    connectCalls: () => connects,
    typingSent,
    open: () => {
      connected = true;
      need().handlers.onConnect();
    },
    close: (reason) => {
      connected = false;
      need().handlers.onDisconnect(reason);
    },
    refuse: (code, willRetry) => {
      connected = false;
      need().handlers.onConnectError(code, willRetry);
    },
    message: (event) => {
      need().handlers.onMessage(event);
    },
    read: (event) => {
      need().handlers.onRead(event);
    },
    typing: (event) => {
      need().handlers.onTyping(event);
    },
    offerUpdated: (event) => {
      need().handlers.onOfferUpdated(event);
    },
    notificationCreated: (event) => {
      need().handlers.onNotificationCreated(event);
    },
  };
}
