import type { MessageType } from '@bholtav/shared-types';
import type { Db, Tx } from './client.js';
import { enqueueOutboxEvent } from './outbox.js';

/**
 * Outbox events about chats (Step 14). Written by the API in the transaction that saves a member's
 * message; routed by the worker to its `chat-events` queue (apps/worker/src/outbox). Step 16 sends
 * a push notification to the recipient from there.
 *
 * The live delivery to open apps does not wait for this event: the API broadcasts the saved
 * message through the realtime service right after the commit.
 *
 * Payload: `ChatMessageCreatedPayload`. It never contains the text of the message: consumers read
 * the row.
 */
export const ChatOutboxEvent = {
  /** A member sent a message (system messages do not raise this event). */
  MessageCreated: 'chat.message_created',
} as const;
export type ChatOutboxEventType = (typeof ChatOutboxEvent)[keyof typeof ChatOutboxEvent];

/** Payload of `chat.message_created`. */
export interface ChatMessageCreatedPayload {
  readonly conversationId: string;
  readonly messageId: string;
  readonly senderId: string;
  readonly recipientId: string;
  readonly type: MessageType;
}

/** Records a chat event in the outbox (call it inside the transaction that saves the message). */
export function enqueueChatEvent(
  db: Db | Tx,
  eventType: ChatOutboxEventType,
  payload: ChatMessageCreatedPayload,
): Promise<string> {
  return enqueueOutboxEvent(db, {
    aggregateType: 'conversation',
    aggregateId: payload.conversationId,
    eventType,
    payload: { ...payload },
  });
}
