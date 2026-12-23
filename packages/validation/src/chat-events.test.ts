import { describe, expect, it } from 'vitest';
import {
  ChatClientEvent,
  chatMessageEventSchema,
  chatReadEventSchema,
  ChatServerEvent,
  chatTypingEventSchema,
  chatTypingRequestSchema,
  offerUpdatedEventSchema,
  realtimeAckSchema,
  RealtimeErrorCode,
  presenceRedisKey,
  socketIoRedisKey,
  userRoom,
} from './chat-events.js';

const ID = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f70';
const AT = '2026-12-23T10:00:00.000Z';

describe('chat events', () => {
  it('names the events and rooms', () => {
    expect(ChatServerEvent).toEqual({
      Message: 'chat:message',
      Read: 'chat:read',
      Typing: 'chat:typing',
      OfferUpdated: 'offer:updated',
      NotificationCreated: 'notification:created',
    });
    expect(ChatClientEvent.Typing).toBe('chat:typing');
    expect(userRoom(ID)).toBe(`user:${ID}`);
    expect(socketIoRedisKey('bholtav:')).toBe('bholtav:socket.io');
    expect(presenceRedisKey('bholtav:', ID)).toBe(`bholtav:presence:${ID}`);
    expect(presenceRedisKey('', ID)).toBe(`presence:${ID}`);
  });

  it('validates the typing request strictly', () => {
    expect(chatTypingRequestSchema.safeParse({ conversationId: ID, isTyping: true }).success).toBe(
      true,
    );
    expect(chatTypingRequestSchema.safeParse({ conversationId: 'x', isTyping: true }).success).toBe(
      false,
    );
    expect(chatTypingRequestSchema.safeParse({ conversationId: ID, isTyping: 'yes' }).success).toBe(
      false,
    );
    // No room or user can be chosen by the client.
    expect(
      chatTypingRequestSchema.safeParse({ conversationId: ID, isTyping: true, userId: ID }).success,
    ).toBe(false);
  });

  it('validates server payloads', () => {
    expect(
      chatTypingEventSchema.safeParse({ conversationId: ID, userId: ID, isTyping: false }).success,
    ).toBe(true);
    expect(
      chatReadEventSchema.safeParse({ conversationId: ID, readerId: ID, readAt: AT }).success,
    ).toBe(true);
    expect(
      chatMessageEventSchema.safeParse({
        conversationId: ID,
        message: {
          id: ID,
          conversationId: ID,
          senderId: null,
          type: 'system',
          text: null,
          image: null,
          offer: null,
          system: { code: 'listing.archived', params: {} },
          createdAt: AT,
        },
      }).success,
    ).toBe(true);
  });

  it('acknowledges with ok or a known error code', () => {
    expect(realtimeAckSchema.safeParse({ ok: true }).success).toBe(true);
    expect(realtimeAckSchema.safeParse({ error: RealtimeErrorCode.RateLimited }).success).toBe(
      true,
    );
    expect(realtimeAckSchema.safeParse({ error: 'boom' }).success).toBe(false);
  });
});

describe('offer:updated', () => {
  const negotiation = {
    id: ID,
    listingId: ID,
    conversationId: ID,
    role: 'buyer',
    status: 'declined',
    closedReason: 'declined',
    declinedAutomatically: false,
    proposals: 1,
    maxProposals: 3,
    isBackup: false,
    agreedPricePaise: null,
    expiresAt: null,
    createdAt: AT,
    updatedAt: AT,
    closedAt: AT,
    offers: [],
    allowedActions: [],
    reservation: null,
  };

  it('carries the recipient view of the negotiation', () => {
    expect(offerUpdatedEventSchema.safeParse({ conversationId: ID, negotiation }).success).toBe(
      true,
    );
  });

  it('never carries a hidden minimum or a stored decline reason', () => {
    const parsed = offerUpdatedEventSchema.parse({
      conversationId: ID,
      negotiation: { ...negotiation, minPricePaise: 100_000, declineReason: 'below_minimum' },
    });
    expect(parsed.negotiation).not.toHaveProperty('minPricePaise');
    expect(parsed.negotiation).not.toHaveProperty('declineReason');
    expect(
      offerUpdatedEventSchema.safeParse({
        conversationId: ID,
        negotiation: { ...negotiation, closedReason: 'below_minimum' },
      }).success,
    ).toBe(false);
  });
});
