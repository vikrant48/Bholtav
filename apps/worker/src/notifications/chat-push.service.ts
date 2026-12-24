import { Inject, Injectable } from '@nestjs/common';
import type { ChatMessageCreatedPayload } from '@bholtav/db';
import type { ChatPushContent, ChatPushPreview } from '@bholtav/i18n';
import { messagePreview } from '@bholtav/validation';
import type { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';
import { QueueService } from '../queue/queue.service.js';
import { REDIS } from '../redis/redis.module.js';
import { CHAT_PUSH_JOB, PUSH_NOTIFICATIONS_QUEUE } from './notification-queues.js';
import { type ChatPushContext, NotificationsRepository } from './notifications.repository.js';
import { PresenceReader } from './push-limits.js';
import { type PushOutcome, PushService } from './push.service.js';

/** The delayed job of one chat push batch. */
export interface ChatPushJobData {
  readonly recipientId: string;
  readonly conversationId: string;
}

export type ChatPushResult =
  PushOutcome | { readonly skipped: 'online' | 'read' | 'conversation_gone' };

/** Redis key of an open batch (the client adds REDIS_KEY_PREFIX). */
export function chatBatchKey(recipientId: string, conversationId: string): string {
  return `chat-push:${recipientId}:${conversationId}`;
}

/** The push content of a batch, or null when there is nothing unread any more. */
export function chatPushContent(context: ChatPushContext): ChatPushContent | null {
  const { latest } = context;
  // No message of the other member since the last read: nothing to push.
  if (context.unreadCount <= 0 || latest === null) return null;
  let preview: ChatPushPreview;
  if (latest.type === 'image') preview = { kind: 'image' };
  else if (latest.type === 'offer') preview = { kind: 'offer' };
  else preview = { kind: 'text', text: messagePreview(latest.body ?? '') };
  return {
    type: 'chat.message',
    senderName: context.senderName ?? 'Bhavbol',
    count: context.unreadCount,
    preview,
  };
}

/**
 * Chat message pushes (Step 16; push only, never a notification center row: user decision).
 *
 * Batched per recipient and conversation: the first message opens a batch (a Redis key) and
 * schedules ONE delayed job (CHAT_PUSH_DELAY_SECONDS); messages arriving meanwhile only find the
 * open batch. When the job runs it closes the batch and pushes the recipient's unread messages of
 * that chat: "<name>: <preview>" for one, "N new messages" for several. Nothing is sent when the
 * recipient has the app open (realtime presence: user decision) or read the chat meanwhile.
 * System messages never raise the event.
 */
@Injectable()
export class ChatPushService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly queues: QueueService,
    private readonly repository: NotificationsRepository,
    private readonly presence: PresenceReader,
    private readonly push: PushService,
  ) {}

  /** `chat.message_created`: opens a batch (and schedules its push) or joins the open one. */
  async onMessageCreated(
    eventId: string,
    payload: ChatMessageCreatedPayload,
  ): Promise<'scheduled' | 'batched' | 'skipped'> {
    if (payload.type === 'system') return 'skipped';
    const key = chatBatchKey(payload.recipientId, payload.conversationId);
    const delaySeconds = this.env.CHAT_PUSH_DELAY_SECONDS;
    // The key outlives the delay a little, so a lost job never blocks pushes for long.
    const opened = await this.redis.set(key, eventId, 'EX', delaySeconds + 60, 'NX');
    if (opened === null) return 'batched';
    const data: ChatPushJobData = {
      recipientId: payload.recipientId,
      conversationId: payload.conversationId,
    };
    try {
      await this.queues.queue(PUSH_NOTIFICATIONS_QUEUE).add(CHAT_PUSH_JOB, data, {
        delay: delaySeconds * 1_000,
        jobId: `chat-${payload.recipientId}-${payload.conversationId}-${eventId}`,
      });
    } catch (error) {
      // Let the retried event open the batch again.
      await this.redis.del(key).catch(() => undefined);
      throw error;
    }
    return 'scheduled';
  }

  /** The delayed job: closes the batch and pushes what is still unread. */
  async sendBatch(
    job: ChatPushJobData,
    options: { readonly firstAttempt?: boolean } = {},
  ): Promise<ChatPushResult> {
    // Messages from now on open a new batch.
    await this.redis.del(chatBatchKey(job.recipientId, job.conversationId));
    if (await this.presence.isOnline(job.recipientId)) return { skipped: 'online' };
    const context = await this.repository.chatPushContext(job.conversationId, job.recipientId);
    if (context === undefined) return { skipped: 'conversation_gone' };
    const content = chatPushContent(context);
    if (content === null) return { skipped: 'read' };
    return this.push.send(
      { userId: job.recipientId, content, conversationId: job.conversationId },
      options,
    );
  }
}
