import type {
  ChatMessage,
  Conversation,
  ConversationsPage,
  MessagesPage,
} from '@bholtav/api-client';
import { type ChatReadEvent, messagePreview } from '@bholtav/validation';
import type { InfiniteData } from '@tanstack/react-query';

/*
 * Pure updates of the cached chat data, used for messages that arrive live (`chat:message`),
 * messages the user sends, and read receipts (`chat:read`).
 */

export type MessagePages = InfiniteData<MessagesPage>;
export type ConversationPages = InfiniteData<ConversationsPage>;

/** Newest first: by time, then by ID (UUIDv7, so later IDs sort later). */
export function newestFirst(a: ChatMessage, b: ChatMessage): number {
  if (a.createdAt !== b.createdAt) return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** Adds messages to the loaded pages (newest page first); ones already there are skipped. */
export function addMessages(
  data: MessagePages | undefined,
  messages: readonly ChatMessage[],
): MessagePages | undefined {
  if (data === undefined) return undefined;
  const known = new Set(data.pages.flatMap((page) => page.items.map((item) => item.id)));
  const fresh = messages.filter((message) => !known.has(message.id));
  if (fresh.length === 0) return data;
  const [first, ...rest] = data.pages;
  if (first === undefined) return data;
  return {
    ...data,
    pages: [{ ...first, items: [...fresh, ...first.items].sort(newestFirst) }, ...rest],
  };
}

/** The newest loaded message, or null. */
export function newestMessage(data: MessagePages | undefined): ChatMessage | null {
  return data?.pages[0]?.items[0] ?? null;
}

/** Every loaded message, newest first. */
export function allMessages(data: MessagePages | undefined): ChatMessage[] {
  return data?.pages.flatMap((page) => page.items) ?? [];
}

/**
 * A conversation after a new message: its last message (unless it already has a newer one) and,
 * for a message from the other member that the viewer is not looking at, one more unread.
 */
export function withMessage(
  conversation: Conversation,
  message: ChatMessage,
  viewerId: string | null,
  countUnread: boolean,
): Conversation {
  const last = conversation.lastMessage;
  if (last !== null && Date.parse(last.createdAt) > Date.parse(message.createdAt)) {
    return conversation;
  }
  const fromOther = message.senderId !== null && message.senderId !== viewerId;
  return {
    ...conversation,
    lastMessage: {
      type: message.type,
      preview:
        message.type === 'text' && message.text !== null ? messagePreview(message.text) : null,
      senderId: message.senderId,
      createdAt: message.createdAt,
    },
    unreadCount: conversation.unreadCount + (countUnread && fromOther ? 1 : 0),
  };
}

/**
 * The chat list after a new message: the conversation is updated and moved to the top. `found` is
 * false when the conversation is not loaded (a new chat): the list must then be fetched again.
 */
export function listWithMessage(
  data: ConversationPages | undefined,
  message: ChatMessage,
  viewerId: string | null,
  countUnread: boolean,
): { data: ConversationPages | undefined; found: boolean } {
  if (data === undefined) return { data, found: false };
  const current = data.pages
    .flatMap((page) => page.items)
    .find((item) => item.id === message.conversationId);
  if (current === undefined) return { data, found: false };
  const updated = withMessage(current, message, viewerId, countUnread);
  if (updated === current) return { data, found: true };
  const pages = data.pages.map((page) => ({
    ...page,
    items: page.items.filter((item) => item.id !== message.conversationId),
  }));
  const [first, ...rest] = pages;
  if (first === undefined) return { data, found: false };
  return {
    data: { ...data, pages: [{ ...first, items: [updated, ...first.items] }, ...rest] },
    found: true,
  };
}

/**
 * A conversation after a `chat:read` event: the other member's read time moves forward (read
 * receipts); the viewer's own read (on another device) clears its unread count.
 */
export function withRead(
  conversation: Conversation,
  event: ChatReadEvent,
  viewerId: string | null,
): Conversation {
  if (event.conversationId !== conversation.id) return conversation;
  if (event.readerId === viewerId) return { ...conversation, unreadCount: 0 };
  if (event.readerId !== conversation.otherUser.id) return conversation;
  const current = conversation.otherLastReadAt;
  if (current !== null && Date.parse(current) >= Date.parse(event.readAt)) return conversation;
  return { ...conversation, otherLastReadAt: event.readAt };
}

export function listWithRead(
  data: ConversationPages | undefined,
  event: ChatReadEvent,
  viewerId: string | null,
): ConversationPages | undefined {
  if (data === undefined) return undefined;
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      items: page.items.map((item) => withRead(item, event, viewerId)),
    })),
  };
}

/** The chat list with one conversation's unread count cleared (after marking it read). */
export function listWithoutUnread(
  data: ConversationPages | undefined,
  conversationId: string,
): ConversationPages | undefined {
  if (data === undefined) return undefined;
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      items: page.items.map((item) =>
        item.id === conversationId ? { ...item, unreadCount: 0 } : item,
      ),
    })),
  };
}
