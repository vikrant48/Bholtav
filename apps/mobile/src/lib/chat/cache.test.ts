import { describe, expect, it } from '@jest/globals';
import { conversation, OTHER_ID, textMessage, VIEWER_ID } from '@/test-utils/chat-fixtures';
import {
  addMessages,
  type ConversationPages,
  listWithMessage,
  listWithoutUnread,
  listWithRead,
  type MessagePages,
  newestMessage,
  withMessage,
  withRead,
} from './cache';

const CHAT = conversation(1);
const ID = CHAT.id;

function pages(...items: ReturnType<typeof textMessage>[][]): MessagePages {
  return {
    pages: items.map((page, index) => ({
      items: page,
      nextCursor: index < items.length - 1 ? `c${String(index)}` : null,
    })),
    pageParams: items.map((_, index) => (index === 0 ? null : `c${String(index - 1)}`)),
  };
}

describe('chat cache updates', () => {
  it('adds new messages to the newest page, newest first, without duplicates', () => {
    const m1 = textMessage(1, { conversationId: ID });
    const m2 = textMessage(2, { conversationId: ID });
    const m3 = textMessage(3, { conversationId: ID });
    const data = pages([m2], [m1]);
    const added = addMessages(data, [m3, m2]);
    expect(added?.pages[0]?.items.map((m) => m.id)).toEqual([m3.id, m2.id]);
    expect(added?.pages[1]?.items).toEqual([m1]);
    expect(addMessages(data, [m1])).toBe(data);
    expect(addMessages(undefined, [m3])).toBeUndefined();
    expect(newestMessage(added)).toEqual(m3);
  });

  it('updates the last message and counts unread messages from the other member', () => {
    const fromOther = textMessage(5, { conversationId: ID, text: '  Still   available? ' });
    const updated = withMessage(CHAT, fromOther, VIEWER_ID, true);
    expect(updated.lastMessage).toEqual({
      type: 'text',
      preview: 'Still available?',
      senderId: OTHER_ID,
      createdAt: fromOther.createdAt,
    });
    expect(updated.unreadCount).toBe(1);
    // On screen: not unread.
    expect(withMessage(CHAT, fromOther, VIEWER_ID, false).unreadCount).toBe(0);
    // Own messages never count.
    const own = textMessage(6, { conversationId: ID, senderId: VIEWER_ID });
    expect(withMessage(CHAT, own, VIEWER_ID, true).unreadCount).toBe(0);
    // An older message does not replace a newer last message.
    const old = textMessage(-120, { conversationId: ID });
    expect(withMessage(CHAT, old, VIEWER_ID, true)).toBe(CHAT);
  });

  it('moves a chat to the top of the list, or reports it missing', () => {
    const a = conversation(1);
    const b = conversation(2);
    const list: ConversationPages = {
      pages: [
        { items: [b], nextCursor: 'x' },
        { items: [a], nextCursor: null },
      ],
      pageParams: [null, 'x'],
    };
    const message = textMessage(10, { conversationId: a.id });
    const result = listWithMessage(list, message, VIEWER_ID, true);
    expect(result.found).toBe(true);
    expect(result.data?.pages[0]?.items.map((item) => item.id)).toEqual([a.id, b.id]);
    expect(result.data?.pages[1]?.items).toEqual([]);
    expect(result.data?.pages[0]?.items[0]?.unreadCount).toBe(1);

    const unknown = textMessage(11, { conversationId: conversation(3).id });
    expect(listWithMessage(list, unknown, VIEWER_ID, true)).toEqual({ data: list, found: false });
  });

  it('applies read receipts: the other member’s read time only moves forward', () => {
    const readAt = '2026-12-20T09:30:00.000Z';
    const read = withRead(CHAT, { conversationId: ID, readerId: OTHER_ID, readAt }, VIEWER_ID);
    expect(read.otherLastReadAt).toBe(readAt);
    const earlier = withRead(
      read,
      { conversationId: ID, readerId: OTHER_ID, readAt: '2026-12-20T09:00:00.000Z' },
      VIEWER_ID,
    );
    expect(earlier.otherLastReadAt).toBe(readAt);
    // The viewer read it on another device.
    const unread = { ...CHAT, unreadCount: 4 };
    expect(
      withRead(unread, { conversationId: ID, readerId: VIEWER_ID, readAt }, VIEWER_ID).unreadCount,
    ).toBe(0);
    // Another chat's event changes nothing.
    expect(
      withRead(CHAT, { conversationId: conversation(2).id, readerId: OTHER_ID, readAt }, VIEWER_ID),
    ).toBe(CHAT);

    const list: ConversationPages = {
      pages: [{ items: [unread], nextCursor: null }],
      pageParams: [null],
    };
    expect(
      listWithRead(list, { conversationId: ID, readerId: OTHER_ID, readAt }, VIEWER_ID)?.pages[0]
        ?.items[0]?.otherLastReadAt,
    ).toBe(readAt);
    expect(listWithoutUnread(list, ID)?.pages[0]?.items[0]?.unreadCount).toBe(0);
  });
});
