import { Injectable, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { ModerationOutboxEvent, type OutboxEventMessage } from '@bholtav/db';
import type { Job } from 'bullmq';
import { QueueService } from '../queue/queue.service.js';
import { AccountSanctionsService } from './account-sanctions.service.js';
import { ListingModerationAlertsService } from './listing-moderation-alerts.service.js';
import {
  LIFT_SUSPENSIONS_EVERY_MS,
  LIFT_SUSPENSIONS_JOB,
  MODERATION_ALERTS_QUEUE,
  MODERATION_MAINTENANCE_QUEUE,
  USER_SANCTIONS_QUEUE,
} from './moderation-queues.js';

const RETRIES = { attempts: 8, backoff: { type: 'exponential', delay: 5_000 } } as const;
const REPEATING_JOB_OPTIONS = { attempts: 1, removeOnComplete: 30, removeOnFail: 100 } as const;

/**
 * The jobs of moderation: seller alerts about rejected and removed listings (Step 19); the removal
 * of a banned user's remaining live listings and the automatic end of suspensions (Step 20).
 */
@Injectable()
export class ModerationProcessor implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly queues: QueueService,
    private readonly alerts: ListingModerationAlertsService,
    private readonly sanctions: AccountSanctionsService,
  ) {}

  /** Retries for the jobs the outbox relay adds (it starts at bootstrap, after this). */
  onModuleInit(): void {
    this.queues.setJobDefaults(MODERATION_ALERTS_QUEUE, RETRIES);
    this.queues.setJobDefaults(USER_SANCTIONS_QUEUE, RETRIES);
  }

  async onApplicationBootstrap(): Promise<void> {
    this.queues.createWorker(
      MODERATION_ALERTS_QUEUE,
      async (job: Job<OutboxEventMessage>) => {
        if (job.data.aggregateType !== 'listing') {
          throw new Error(`Unknown job ${job.name} (${job.data.aggregateType})`);
        }
        return this.alerts.handle({
          id: job.data.id,
          eventType: job.name,
          aggregateId: job.data.aggregateId,
          payload: job.data.payload,
        });
      },
      { concurrency: 4 },
    );

    this.queues.createWorker(
      USER_SANCTIONS_QUEUE,
      async (job: Job<OutboxEventMessage>) => {
        if (job.name !== ModerationOutboxEvent.UserBanned || job.data.aggregateType !== 'user') {
          throw new Error(`Unknown job ${job.name} (${job.data.aggregateType})`);
        }
        return this.sanctions.handleBan(job.data.aggregateId);
      },
      { concurrency: 2 },
    );

    this.queues.createWorker(
      MODERATION_MAINTENANCE_QUEUE,
      async (job: Job) => {
        if (job.name === LIFT_SUSPENSIONS_JOB) return this.sanctions.liftDueSuspensions();
        throw new Error(`Unknown job ${job.name}`);
      },
      // One run at a time: two would only skip each other's locked rows.
      { concurrency: 1 },
    );
    await this.queues
      .queue(MODERATION_MAINTENANCE_QUEUE)
      .upsertJobScheduler(
        LIFT_SUSPENSIONS_JOB,
        { every: LIFT_SUSPENSIONS_EVERY_MS },
        { name: LIFT_SUSPENSIONS_JOB, opts: REPEATING_JOB_OPTIONS },
      );
  }
}
