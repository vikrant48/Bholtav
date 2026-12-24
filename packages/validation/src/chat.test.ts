import { describe, expect, it } from 'vitest';
import {
  CHAT_PAGE_SIZE,
  conversationSchema,
  conversationsQuerySchema,
  markReadSchema,
  MAX_CHAT_PAGE_SIZE,
  MAX_MESSAGE_LENGTH,
  MESSAGE_PREVIEW_LENGTH,
  messagePreview,
  messageSchema,
  messagesPageSchema,
  messagesQuerySchema,
  sendMessageSchema,
  startConversationSchema,
} from './chat.js';
import { ValidationMessage } from './messages.js';

const ID = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f70';
const OTHER = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f71';
const AT = '2026-12-23T10:00:00.000Z';

const textMessage = {
  id: ID,
  conversationId: ID,
  senderId: OTHER,
  type: 'text',
  text: 'Is it still available?',
  image: null,
  offer: null,
  system: null,
  createdAt: AT,
} as const;

function firstIssue(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.error?.issues[0]?.message;
}

describe('sendMessageSchema', () => {
  it('accepts text (trimmed) and images', () => {
    expect(sendMessageSchema.parse({ type: 'text', text: '  hello  ' })).toEqual({
      type: 'text',
      text: 'hello',
    });
    expect(sendMessageSchema.parse({ type: 'image', mediaId: ID })).toEqual({
      type: 'image',
      mediaId: ID,
    });
  });

  it('refuses empty and too long text', () => {
    expect(firstIssue(sendMessageSchema.safeParse({ type: 'text', text: '   ' }))).toBe(
      ValidationMessage.ChatTextRequired,
    );
    expect(
      firstIssue(
        sendMessageSchema.safeParse({ type: 'text', text: 'a'.repeat(MAX_MESSAGE_LENGTH + 1) }),
      ),
    ).toBe(ValidationMessage.ChatTextTooLong);
    expect(
      sendMessageSchema.safeParse({ type: 'text', text: 'a'.repeat(MAX_MESSAGE_LENGTH) }).success,
    ).toBe(true);
  });

  it('refuses other types, extra keys and bad media IDs', () => {
    expect(sendMessageSchema.safeParse({ type: 'system', text: 'x' }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ type: 'offer', offerId: ID }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ type: 'text', text: 'x', mediaId: ID }).success).toBe(
      false,
    );
    expect(sendMessageSchema.safeParse({ type: 'image', mediaId: 'nope' }).success).toBe(false);
  });

  it('does not itself refuse contact details (the server decides, deals allow them)', () => {
    expect(sendMessageSchema.safeParse({ type: 'text', text: '9876543210' }).success).toBe(true);
  });
});

describe('startConversationSchema and markReadSchema', () => {
  it('need a UUID and nothing else', () => {
    expect(startConversationSchema.safeParse({ listingId: ID }).success).toBe(true);
    expect(startConversationSchema.safeParse({ listingId: 'x' }).success).toBe(false);
    expect(startConversationSchema.safeParse({ listingId: ID, buyerId: ID }).success).toBe(false);
    expect(markReadSchema.safeParse({ lastReadMessageId: ID }).success).toBe(true);
    expect(markReadSchema.safeParse({}).success).toBe(false);
  });
});

describe('messageSchema', () => {
  it('accepts each type with its own content', () => {
    expect(messageSchema.safeParse(textMessage).success).toBe(true);
    expect(
      messageSchema.safeParse({
        ...textMessage,
        type: 'image',
        text: null,
        image: {
          url: 'https://media.example/private/x?sig=1',
          width: 800,
          height: 600,
          thumbUrl: 'https://media.example/private/t?sig=1',
        },
      }).success,
    ).toBe(true);
    expect(
      messageSchema.safeParse({
        ...textMessage,
        type: 'offer',
        text: null,
        offer: {
          negotiationId: OTHER,
          offerId: ID,
          round: 1,
          maxRounds: 3,
          kind: 'buyer_range',
          minPaise: 100_000,
          maxPaise: 120_000,
          pricePaise: null,
          message: null,
          status: 'pending',
          acceptedPricePaise: null,
          declinedAutomatically: false,
          negotiationStatus: 'awaiting_seller',
          expiresAt: AT,
          isBackup: false,
          allowedActions: ['withdraw'],
        },
      }).success,
    ).toBe(true);
    expect(
      messageSchema.safeParse({
        ...textMessage,
        type: 'system',
        senderId: null,
        text: null,
        system: { code: 'listing.sold', params: {} },
      }).success,
    ).toBe(true);
  });

  it('refuses content that does not match the type', () => {
    expect(messageSchema.safeParse({ ...textMessage, text: null }).success).toBe(false);
    expect(
      messageSchema.safeParse({
        ...textMessage,
        system: { code: 'listing.sold', params: {} },
      }).success,
    ).toBe(false);
    // System messages have no sender, others always have one.
    expect(
      messageSchema.safeParse({
        ...textMessage,
        type: 'system',
        text: null,
        system: { code: 'listing.sold', params: {} },
      }).success,
    ).toBe(false);
    expect(messageSchema.safeParse({ ...textMessage, senderId: null }).success).toBe(false);
  });

  it('pages messages', () => {
    expect(messagesPageSchema.safeParse({ items: [textMessage], nextCursor: null }).success).toBe(
      true,
    );
  });
});

describe('conversationSchema', () => {
  const conversation = {
    id: ID,
    role: 'buyer',
    listing: {
      id: OTHER,
      title: 'Teak dining table',
      pricePaise: 1_500_000,
      status: 'active',
      coverThumbUrl: 'https://cdn.example/images/x/thumb.webp',
    },
    otherUser: { id: OTHER, displayName: 'Asha', avatarUrl: null },
    lastMessage: { type: 'text', preview: 'Is it available?', senderId: ID, createdAt: AT },
    unreadCount: 2,
    otherLastReadAt: null,
    dealAccepted: false,
    blocked: false,
    createdAt: AT,
  };

  it('accepts a conversation, a deleted other user and an unavailable listing', () => {
    expect(conversationSchema.safeParse(conversation).success).toBe(true);
    expect(
      conversationSchema.safeParse({
        ...conversation,
        otherUser: { id: OTHER, displayName: null, avatarUrl: null },
        listing: { ...conversation.listing, status: 'unavailable', pricePaise: null },
        lastMessage: null,
      }).success,
    ).toBe(true);
  });

  it('refuses private listing statuses and unknown roles', () => {
    expect(
      conversationSchema.safeParse({
        ...conversation,
        listing: { ...conversation.listing, status: 'draft' },
      }).success,
    ).toBe(false);
    expect(conversationSchema.safeParse({ ...conversation, role: 'admin' }).success).toBe(false);
  });
});

describe('queries', () => {
  it('defaults and bounds the page size', () => {
    expect(conversationsQuerySchema.parse({})).toEqual({ limit: CHAT_PAGE_SIZE });
    expect(messagesQuerySchema.parse({ limit: String(MAX_CHAT_PAGE_SIZE) }).limit).toBe(
      MAX_CHAT_PAGE_SIZE,
    );
    expect(messagesQuerySchema.safeParse({ limit: String(MAX_CHAT_PAGE_SIZE + 1) }).success).toBe(
      false,
    );
    expect(messagesQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
  });

  it('takes `after` for resync, but not together with a cursor', () => {
    expect(messagesQuerySchema.parse({ after: AT })).toEqual({ after: AT, limit: CHAT_PAGE_SIZE });
    expect(messagesQuerySchema.safeParse({ after: 'yesterday' }).success).toBe(false);
    expect(messagesQuerySchema.safeParse({ after: AT, cursor: 'abc' }).success).toBe(false);
  });
});

describe('messagePreview', () => {
  it('keeps the first characters with whitespace collapsed', () => {
    expect(messagePreview('Hello\n\n  there')).toBe('Hello there');
    expect(Array.from(messagePreview('🙂'.repeat(200)))).toHaveLength(MESSAGE_PREVIEW_LENGTH);
    expect(messagePreview(`${'a'.repeat(119)} b`)).toBe('a'.repeat(119));
  });
});
