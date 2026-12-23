import type { RateLimitRule } from '../rate-limit/rate-limiter.service.js';

/** Sending messages, per user (brief §5: rate limits on messages). */
export const CHAT_SEND_LIMIT = { limit: 30, windowSeconds: 60 } as const satisfies RateLimitRule;

/** Starting new conversations, per user (reopening an existing one is not counted). */
export const CHAT_START_LIMIT = {
  limit: 30,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

/** Marking conversations read, per user. */
export const CHAT_READ_LIMIT = { limit: 120, windowSeconds: 60 } as const satisfies RateLimitRule;

/** Listing statuses in which a buyer can start a new conversation. */
export const CHAT_STARTABLE_STATUSES = ['active', 'reserved'] as const;

/** Idempotency scope of sending a message. */
export const SEND_MESSAGE_SCOPE = 'chat.send_message';

/** How long a send's idempotency key is kept (retries within this time get the same message). */
export const SEND_MESSAGE_KEY_TTL_SECONDS = 24 * 3600;
