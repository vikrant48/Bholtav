import { z } from 'zod';
import { messageSchema } from './chat.js';
import { ValidationMessage } from './messages.js';
import { negotiationSchema } from './offers.js';

/*
 * Realtime chat events (Step 14): the contract between the API (which emits through the Redis
 * emitter after saving), the realtime service (Socket.IO gateway) and the apps.
 *
 * - A socket authenticates with its access token (`auth.token` in the handshake) and joins only
 *   its user's room, `userRoom(userId)`. Clients never choose rooms.
 * - Server → client events go to the user rooms of the conversation's members.
 * - The only client → server event is `chat:typing`; the realtime service checks membership and
 *   forwards it to the other member only.
 *
 * Payloads never contain phone numbers, exact locations or hidden minimum prices.
 */

/** Socket.IO room of one user (every socket of that user, on every server). */
export function userRoom(userId: string): string {
  return `user:${userId}`;
}

/**
 * Redis channel key of the Socket.IO Redis adapter (realtime service) and of every Redis emitter
 * (API, worker): `<REDIS_KEY_PREFIX>socket.io`. All of them must use the same value, or emitted
 * events never reach the sockets. Pub/sub channels do not get ioredis' `keyPrefix`, hence this.
 */
export function socketIoRedisKey(redisKeyPrefix: string): string {
  return `${redisKeyPrefix}socket.io`;
}

/**
 * Redis key of a user's presence (Step 16): a sorted set of that user's open sockets (member =
 * socket ID, score = last heartbeat in ms), kept by the realtime service. The worker reads it to
 * skip chat pushes while the user has the app open (user decision). Pass the prefix the Redis
 * client does not add itself: `''` for a client created with `keyPrefix`.
 */
export function presenceRedisKey(redisKeyPrefix: string, userId: string): string {
  return `${redisKeyPrefix}presence:${userId}`;
}

/** Events the server sends. */
export const ChatServerEvent = {
  /** A message was saved (text, image, offer card or system notice). */
  Message: 'chat:message',
  /** A member read the conversation up to `readAt` (read receipts). */
  Read: 'chat:read',
  /** The other member started or stopped typing. */
  Typing: 'chat:typing',
  /**
   * A negotiation changed (Step 15): clients update its offer cards and the reserved banner. Sent
   * to each member's room with that member's own view (a buyer never gets `declinedAutomatically`).
   */
  OfferUpdated: 'offer:updated',
  /**
   * A notification center row was created for this user (Step 16): clients refresh the Alerts
   * list and show the new unread count. Not sent for chat messages (they have their own badge).
   */
  NotificationCreated: 'notification:created',
} as const;
export type ChatServerEvent = (typeof ChatServerEvent)[keyof typeof ChatServerEvent];

/** Events a client sends. */
export const ChatClientEvent = {
  Typing: 'chat:typing',
} as const;
export type ChatClientEvent = (typeof ChatClientEvent)[keyof typeof ChatClientEvent];

/**
 * Codes in `connect_error` (`error.data.code`) and in `{ error }` acknowledgements. They are
 * codes the apps already translate.
 */
export const RealtimeErrorCode = {
  /** Missing, invalid, expired or revoked access token: get a fresh token and reconnect. */
  Unauthenticated: 'auth.unauthenticated',
  /** A malformed event payload. */
  Invalid: 'validation.invalid',
  /** Not a member of that conversation (or no such conversation). */
  ConversationNotFound: 'chat.conversation_not_found',
  /** Too many events: slow down. */
  RateLimited: 'rate_limit.exceeded',
  /** Something failed on the server; the event was not delivered. */
  Unavailable: 'common.error.unexpected',
} as const;
export type RealtimeErrorCode = (typeof RealtimeErrorCode)[keyof typeof RealtimeErrorCode];

/** While typing, clients send `isTyping: true` at most this often. */
export const TYPING_SEND_INTERVAL_MS = 3000;
/** Clients show "… is typing" for this long after the last typing event. */
export const TYPING_DISPLAY_MS = 5000;

const timestampSchema = z.iso.datetime({ offset: true });

/** `chat:message`. */
export const chatMessageEventSchema = z.object({
  conversationId: z.uuid(),
  message: messageSchema,
});
export type ChatMessageEvent = z.output<typeof chatMessageEventSchema>;

/** `chat:read`: `readerId` has read every message up to `readAt`. */
export const chatReadEventSchema = z.object({
  conversationId: z.uuid(),
  readerId: z.uuid(),
  readAt: timestampSchema,
});
export type ChatReadEvent = z.output<typeof chatReadEventSchema>;

/** `chat:typing` from the server: the other member's typing state. */
export const chatTypingEventSchema = z.object({
  conversationId: z.uuid(),
  userId: z.uuid(),
  isTyping: z.boolean(),
});
export type ChatTypingEvent = z.output<typeof chatTypingEventSchema>;

/** `offer:updated`: the negotiation as the recipient sees it (role, allowed actions, …). */
export const offerUpdatedEventSchema = z.object({
  conversationId: z.uuid(),
  negotiation: negotiationSchema,
});
export type OfferUpdatedEvent = z.output<typeof offerUpdatedEventSchema>;

/** `notification:created`: the user's unread notification count after the new row. */
export const notificationCreatedEventSchema = z.object({
  unreadCount: z.number().int().nonnegative(),
});
export type NotificationCreatedEvent = z.output<typeof notificationCreatedEventSchema>;

/** `chat:typing` from a client. */
export const chatTypingRequestSchema = z.strictObject(
  {
    conversationId: z.uuid({ error: ValidationMessage.Invalid }),
    isTyping: z.boolean({ error: ValidationMessage.Invalid }),
  },
  { error: ValidationMessage.Invalid },
);
export type ChatTypingRequest = z.output<typeof chatTypingRequestSchema>;

/** Acknowledgement of a client event. */
export const realtimeAckSchema = z.union([
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({
    error: z.enum([
      RealtimeErrorCode.Unauthenticated,
      RealtimeErrorCode.Invalid,
      RealtimeErrorCode.ConversationNotFound,
      RealtimeErrorCode.RateLimited,
      RealtimeErrorCode.Unavailable,
    ]),
  }),
]);
export type RealtimeAck = z.output<typeof realtimeAckSchema>;

/** Socket.IO typings (`Server<ChatClientToServerEvents, ChatServerToClientEvents>`). */
export interface ChatServerToClientEvents {
  'chat:message': (payload: ChatMessageEvent) => void;
  'chat:read': (payload: ChatReadEvent) => void;
  'chat:typing': (payload: ChatTypingEvent) => void;
  'offer:updated': (payload: OfferUpdatedEvent) => void;
  'notification:created': (payload: NotificationCreatedEvent) => void;
}

export interface ChatClientToServerEvents {
  'chat:typing': (payload: ChatTypingRequest, ack: (response: RealtimeAck) => void) => void;
}
