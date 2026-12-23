import { Injectable, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import {
  type ChatMessageCreatedPayload,
  ChatOutboxEvent,
  type OutboxEventMessage,
} from '@bholtav/db';
import type { Job } from 'bullmq';
import { ChatPushService } from '../notifications/chat-push.service.js';
import { QueueService } from '../queue/queue.service.js';
import { CHAT_EVENTS_QUEUE, CHAT_SYSTEM_MESSAGES_QUEUE } from './chat-queues.js';
import { ChatSystemMessagesService } from './chat-system-messages.service.js';

const RETRIES = { attempts: 8, backoff: { type: 'exponential', delay: 5_000 } } as const;

/** The jobs of chat (Step 14): message events and system notices about listings. */
@Injectable()
export class ChatProcessor implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly queues: QueueService,
    private readonly systemMessages: ChatSystemMessagesService,
    private readonly chatPush: ChatPushService,
  ) {}

  /** Retries for the jobs the outbox relay adds (it starts at bootstrap, after this). */
  onModuleInit(): void {
    this.queues.setJobDefaults(CHAT_EVENTS_QUEUE, RETRIES);
    this.queues.setJobDefaults(CHAT_SYSTEM_MESSAGES_QUEUE, RETRIES);
  }

  onApplicationBootstrap(): void {
    this.queues.createWorker(
      CHAT_EVENTS_QUEUE,
      async (job: Job<OutboxEventMessage>) => {
        if (
          job.name !== ChatOutboxEvent.MessageCreated ||
          job.data.aggregateType !== 'conversation'
        ) {
          throw new Error(`Unknown job ${job.name} (${job.data.aggregateType})`);
        }
        // The API already broadcast the message to open apps; this only schedules the push.
        return this.chatPush.onMessageCreated(
          job.data.id,
          job.data.payload as unknown as ChatMessageCreatedPayload,
        );
      },
      { concurrency: 8 },
    );

    this.queues.createWorker(
      CHAT_SYSTEM_MESSAGES_QUEUE,
      async (job: Job<OutboxEventMessage>) => {
        if (job.data.aggregateType !== 'listing') {
          throw new Error(`Unknown job ${job.name} (${job.data.aggregateType})`);
        }
        return this.systemMessages.handleListingEvent(job.name, job.data.aggregateId);
      },
      { concurrency: 4 },
    );
  }
}
