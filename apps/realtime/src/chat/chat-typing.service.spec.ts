import { randomUUID } from 'node:crypto';
import { RealtimeErrorCode } from '@bholtav/validation';
import type { SocketAuth } from '../auth/access-token.verifier.js';
import { RealtimeConnectError, type SocketAuthenticator } from '../auth/socket-authenticator.js';
import { ChatTypingService } from './chat-typing.service.js';
import type { ConversationMembers } from './conversation-members.repository.js';
import type { ConversationMembersService } from './conversation-members.service.js';
import { RateLimitUnavailableError, type TypingRateLimiter } from './typing-rate-limiter.js';

const buyerId = randomUUID();
const sellerId = randomUUID();
const conversationId = randomUUID();
const MEMBERS: ConversationMembers = { buyerId, sellerId };

function authOf(userId: string): SocketAuth {
  return {
    userId,
    role: 'user',
    sessionId: randomUUID(),
    deviceId: randomUUID(),
    expiresAt: Date.now() + 600_000,
  };
}

function service(
  options: {
    allow?: () => Promise<boolean>;
    isRevoked?: () => Promise<boolean>;
    members?: ConversationMembers | undefined;
  } = {},
) {
  const find = vi.fn(() => Promise.resolve('members' in options ? options.members : MEMBERS));
  const subject = new ChatTypingService(
    { allow: options.allow ?? (() => Promise.resolve(true)) } as unknown as TypingRateLimiter,
    {
      isRevoked: options.isRevoked ?? (() => Promise.resolve(false)),
    } as unknown as SocketAuthenticator,
    { find } as unknown as ConversationMembersService,
  );
  return { subject, find };
}

describe('ChatTypingService', () => {
  it('forwards a member’s typing state to the other member only', async () => {
    const { subject } = service();
    await expect(
      subject.handle(authOf(buyerId), { conversationId, isTyping: true }),
    ).resolves.toEqual({
      ack: { ok: true },
      recipientId: sellerId,
      event: { conversationId, userId: buyerId, isTyping: true },
    });
    const fromSeller = await subject.handle(authOf(sellerId), { conversationId, isTyping: false });
    expect(fromSeller).toMatchObject({ recipientId: buyerId, event: { isTyping: false } });
  });

  it('refuses malformed payloads before any lookup', async () => {
    const { subject, find } = service();
    for (const payload of [
      undefined,
      'typing',
      { conversationId: 'x', isTyping: true },
      { conversationId, isTyping: 'yes' },
      { conversationId, isTyping: true, room: 'user:someone' },
    ]) {
      await expect(subject.handle(authOf(buyerId), payload)).resolves.toEqual({
        ack: { error: RealtimeErrorCode.Invalid },
      });
    }
    expect(find).not.toHaveBeenCalled();
  });

  it('refuses users who are not members and unknown conversations', async () => {
    await expect(
      service().subject.handle(authOf(randomUUID()), { conversationId, isTyping: true }),
    ).resolves.toEqual({ ack: { error: RealtimeErrorCode.ConversationNotFound } });
    await expect(
      service({ members: undefined }).subject.handle(authOf(buyerId), {
        conversationId,
        isTyping: true,
      }),
    ).resolves.toEqual({ ack: { error: RealtimeErrorCode.ConversationNotFound } });
  });

  it('rate limits, and fails closed when Redis is down', async () => {
    const limited = service({ allow: () => Promise.resolve(false) });
    await expect(
      limited.subject.handle(authOf(buyerId), { conversationId, isTyping: true }),
    ).resolves.toEqual({ ack: { error: RealtimeErrorCode.RateLimited } });
    expect(limited.find).not.toHaveBeenCalled();

    const down = service({ allow: () => Promise.reject(new RateLimitUnavailableError()) });
    await expect(
      down.subject.handle(authOf(buyerId), { conversationId, isTyping: true }),
    ).resolves.toEqual({ ack: { error: RealtimeErrorCode.Unavailable } });

    const sessionsDown = service({
      isRevoked: () => Promise.reject(new RealtimeConnectError(RealtimeErrorCode.Unavailable)),
    });
    await expect(
      sessionsDown.subject.handle(authOf(buyerId), { conversationId, isTyping: true }),
    ).resolves.toEqual({ ack: { error: RealtimeErrorCode.Unavailable } });
  });

  it('tells the gateway to close sockets of signed-out sessions', async () => {
    const { subject, find } = service({ isRevoked: () => Promise.resolve(true) });
    await expect(
      subject.handle(authOf(buyerId), { conversationId, isTyping: true }),
    ).resolves.toEqual({ ack: { error: RealtimeErrorCode.Unauthenticated }, signedOut: true });
    expect(find).not.toHaveBeenCalled();
  });
});
