import { Injectable, Logger } from '@nestjs/common';
import {
  type ChatTypingEvent,
  chatTypingRequestSchema,
  type RealtimeAck,
  RealtimeErrorCode,
} from '@bholtav/validation';
import type { SocketAuth } from '../auth/access-token.verifier.js';
import { RealtimeConnectError, SocketAuthenticator } from '../auth/socket-authenticator.js';
import { ConversationMembersService } from './conversation-members.service.js';
import { RateLimitUnavailableError, TypingRateLimiter } from './typing-rate-limiter.js';

/** What to do with a typing event: the acknowledgement, and the event for the other member. */
export type TypingOutcome =
  | {
      readonly ack: { readonly ok: true };
      readonly recipientId: string;
      readonly event: ChatTypingEvent;
    }
  | {
      readonly ack: Extract<RealtimeAck, { error: string }>;
      /** The session was signed out: the gateway closes the socket. */
      readonly signedOut?: true;
    };

function refused(error: RealtimeErrorCode): TypingOutcome {
  return { ack: { error } };
}

/**
 * `chat:typing` from a client: validated, rate limited, from a session that is still signed in,
 * and only from a member of the conversation. The event goes to the OTHER member only; nothing is
 * stored. Payloads carry IDs and a boolean, never message text or personal data.
 */
@Injectable()
export class ChatTypingService {
  private readonly logger = new Logger('ChatTyping');

  constructor(
    private readonly rateLimiter: TypingRateLimiter,
    private readonly authenticator: SocketAuthenticator,
    private readonly members: ConversationMembersService,
  ) {}

  async handle(auth: SocketAuth, payload: unknown): Promise<TypingOutcome> {
    const request = chatTypingRequestSchema.safeParse(payload);
    if (!request.success) return refused(RealtimeErrorCode.Invalid);

    try {
      if (!(await this.rateLimiter.allow(auth.userId))) {
        return refused(RealtimeErrorCode.RateLimited);
      }
      if (await this.authenticator.isRevoked(auth.sessionId)) {
        return { ack: { error: RealtimeErrorCode.Unauthenticated }, signedOut: true };
      }
      const members = await this.members.find(request.data.conversationId);
      const recipientId =
        members === undefined
          ? undefined
          : ConversationMembersService.otherMember(members, auth.userId);
      if (recipientId === undefined) return refused(RealtimeErrorCode.ConversationNotFound);

      return {
        ack: { ok: true },
        recipientId,
        event: {
          conversationId: request.data.conversationId,
          userId: auth.userId,
          isTyping: request.data.isTyping,
        },
      };
    } catch (error) {
      if (error instanceof RateLimitUnavailableError || error instanceof RealtimeConnectError) {
        return refused(RealtimeErrorCode.Unavailable);
      }
      this.logger.error(`Typing event failed: ${(error as Error).message}`);
      return refused(RealtimeErrorCode.Unavailable);
    }
  }
}
