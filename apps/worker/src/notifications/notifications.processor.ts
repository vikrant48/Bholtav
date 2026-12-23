import { Injectable, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import { QueueService } from '../queue/queue.service.js';
import { type ChatPushJobData, ChatPushService } from './chat-push.service.js';
import { PushTransportError } from './expo-push.client.js';
import {
  CHAT_PUSH_JOB,
  CHECK_RECEIPTS_JOB,
  PUSH_NOTIFICATIONS_QUEUE,
  PUSH_RECEIPTS_QUEUE,
  SEND_PUSH_JOB,
} from './notification-queues.js';
import { type PushJobData, type PushReceiptsJobData, PushService } from './push.service.js';

/** Network and 5xx failures retry with backoff; a refused request (4xx) never does. */
const PUSH_RETRIES = { attempts: 5, backoff: { type: 'exponential', delay: 10_000 } } as const;

/** Turns a non-retryable transport failure into a job failure BullMQ does not retry. */
async function noRetryOn4xx<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof PushTransportError && !error.retryable) {
      throw new UnrecoverableError(error.message);
    }
    throw error;
  }
}

/** The jobs of push notifications (Step 16): sends, batched chat pushes and receipts. */
@Injectable()
export class NotificationsProcessor implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly queues: QueueService,
    private readonly push: PushService,
    private readonly chatPush: ChatPushService,
  ) {}

  onModuleInit(): void {
    this.queues.setJobDefaults(PUSH_NOTIFICATIONS_QUEUE, PUSH_RETRIES);
    this.queues.setJobDefaults(PUSH_RECEIPTS_QUEUE, PUSH_RETRIES);
  }

  onApplicationBootstrap(): void {
    this.queues.createWorker(
      PUSH_NOTIFICATIONS_QUEUE,
      async (job: Job) => {
        const firstAttempt = job.attemptsMade === 0;
        if (job.name === SEND_PUSH_JOB) {
          return noRetryOn4xx(() => this.push.send(job.data as PushJobData, { firstAttempt }));
        }
        if (job.name === CHAT_PUSH_JOB) {
          return noRetryOn4xx(() =>
            this.chatPush.sendBatch(job.data as ChatPushJobData, { firstAttempt }),
          );
        }
        throw new Error(`Unknown job ${job.name}`);
      },
      { concurrency: 16 },
    );
    this.queues.createWorker(
      PUSH_RECEIPTS_QUEUE,
      async (job: Job) => {
        if (job.name !== CHECK_RECEIPTS_JOB) throw new Error(`Unknown job ${job.name}`);
        return noRetryOn4xx(() => this.push.checkReceipts(job.data as PushReceiptsJobData));
      },
      { concurrency: 2 },
    );
  }
}
