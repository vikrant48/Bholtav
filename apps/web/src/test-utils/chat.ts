// Test helper: chat fixtures and fake realtime sockets (no socket.io in unit tests).
import type {
  ChatMessage,
  ChatMessageEvent,
  ChatReadEvent,
  ChatTypingEvent,
  ChatTypingRequest,
  Conversation,
  NotificationCreatedEvent,
  OfferUpdatedEvent,
} from '@bholtav/validation';
import { act } from '@testing-library/react';
import type { ChatSocket, ChatSocketFactory, ChatSocketHandlers } from '@/lib/chat/realtime';
import { makeUser } from './fake-api';
import { PUBLIC_LISTING_ID, SELLER_ID } from './search';

export const CONVERSATION_ID = '0193b3a0-7c1e-7d2a-9f00-00000000c001';
export const OTHER_CONVERSATION_ID = '0193b3a0-7c1e-7d2a-9f00-00000000c002';
/** The signed-in test user (makeSession()). */
export const ME = makeUser().id;
/** The other member: the seller of the test listing. */
export const OTHER = SELLER_ID;

let sequence = 0;

/** A message ID that sorts after the previous ones. */
export function nextMessageId(): string {
  sequence += 1;
  return `0193b3a0-7c1e-7d2a-9f00-${sequence.toString(16).padStart(12, '0')}`;
}

export function makeChatMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: nextMessageId(),
    conversationId: CONVERSATION_ID,
    senderId: OTHER,
    type: 'text',
    text: 'Is it still available?',
    image: null,
    offer: null,
    system: null,
    createdAt: '2026-12-22T10:00:00.000Z',
    ...overrides,
  };
}

export function makeConversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: CONVERSATION_ID,
    role: 'buyer',
    listing: {
      id: PUBLIC_LISTING_ID,
      title: 'iPhone 13, 128 GB',
      pricePaise: 3_500_000,
      status: 'active',
      coverThumbUrl: 'https://cdn.bholtav.test/images/cover/thumb.webp',
    },
    otherUser: { id: OTHER, displayName: 'Ravi', avatarUrl: null },
    lastMessage: {
      type: 'text',
      preview: 'Is it still available?',
      senderId: OTHER,
      createdAt: '2026-12-22T10:00:00.000Z',
    },
    unreadCount: 0,
    otherLastReadAt: null,
    dealAccepted: false,
    blocked: false,
    createdAt: '2026-12-22T09:59:00.000Z',
    ...overrides,
  };
}

/** One fake socket: records tokens and typing events; the test drives its events. */
export interface FakeChatSocket extends ChatSocket {
  readonly handlers: ChatSocketHandlers;
  readonly tokens: string[];
  readonly typing: ChatTypingRequest[];
  closed: boolean;
  willRetry: boolean;
}

/**
 * Fake realtime sockets. Each connect() asks for a token and then connects, unless `refuse` is
 * set (the handshake is refused with that code instead).
 */
export function fakeRealtime() {
  const sockets: FakeChatSocket[] = [];
  let refuse: string | null = null;
  const factory: ChatSocketFactory = ({ auth, handlers }) => {
    const socket: FakeChatSocket = {
      handlers,
      tokens: [],
      typing: [],
      closed: false,
      willRetry: true,
      connect() {
        auth(({ token }) => {
          socket.tokens.push(token);
          if (socket.closed) return;
          if (refuse === null) {
            handlers.onConnect();
          } else {
            socket.willRetry = false;
            handlers.onConnectError(refuse);
          }
        });
      },
      close() {
        socket.closed = true;
      },
      sendTyping(payload) {
        socket.typing.push(payload);
        return Promise.resolve({ ok: true });
      },
    };
    sockets.push(socket);
    return socket;
  };
  const current = (): FakeChatSocket => {
    const socket = sockets.at(-1);
    if (socket === undefined) throw new Error('No socket was created');
    return socket;
  };
  return {
    factory,
    sockets,
    current,
    refuseWith(code: string | null) {
      refuse = code;
    },
    message(event: ChatMessageEvent) {
      act(() => {
        current().handlers.onMessage(event);
      });
    },
    read(event: ChatReadEvent) {
      act(() => {
        current().handlers.onRead(event);
      });
    },
    typing(event: ChatTypingEvent) {
      act(() => {
        current().handlers.onTyping(event);
      });
    },
    offerUpdated(event: OfferUpdatedEvent) {
      act(() => {
        current().handlers.onOfferUpdated(event);
      });
    },
    notificationCreated(event: NotificationCreatedEvent) {
      act(() => {
        current().handlers.onNotificationCreated(event);
      });
    },
    disconnect(reason = 'transport close') {
      act(() => {
        current().handlers.onDisconnect(reason);
      });
    },
    reconnect() {
      act(() => {
        current().handlers.onConnect();
      });
    },
  };
}
