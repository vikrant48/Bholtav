/*
 * Queues of push notifications (Step 16). Kept apart from the processor so the services can import
 * the names without import cycles.
 */

/**
 * Push jobs: `send` (one push to all of a user's devices, after the settings, quiet hours and the
 * hourly cap) and `chat-message` (a delayed, batched chat push).
 */
export const PUSH_NOTIFICATIONS_QUEUE = 'push-notifications';
export const SEND_PUSH_JOB = 'send';
export const CHAT_PUSH_JOB = 'chat-message';

/** Delayed jobs that read the Expo push receipts of sent pushes (dead tokens are removed). */
export const PUSH_RECEIPTS_QUEUE = 'push-receipts';
export const CHECK_RECEIPTS_JOB = 'check-receipts';
