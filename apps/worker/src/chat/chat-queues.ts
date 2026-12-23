/*
 * Queues of chat (Step 14). Kept apart from the processor so the outbox routes and the services
 * can import the names without import cycles.
 */

/**
 * Fed by the outbox relay with `chat.message_created` (a member sent a message): schedules the
 * recipient's batched push notification (Step 16, `ChatPushService`).
 */
export const CHAT_EVENTS_QUEUE = 'chat-events';

/**
 * Fed by the outbox relay with `listing.sold` and `listing.archived`: posts a system message into
 * every chat about that listing.
 */
export const CHAT_SYSTEM_MESSAGES_QUEUE = 'chat-system-messages';
