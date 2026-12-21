import { Injectable, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { ListingOutboxEvent, type OutboxEventMessage } from '@bholtav/db';
import type { Job } from 'bullmq';
import { QueueService } from '../queue/queue.service.js';
import {
  PRICE_DROP_ALERTS_QUEUE,
  SAVED_SEARCH_ALERTS_QUEUE,
  SAVED_SEARCH_MATCHING_QUEUE,
  type SavedSearchAlertJobData,
  SEND_SAVED_SEARCH_ALERT_JOB,
  SWEEP_SAVED_SEARCH_ALERTS_JOB,
} from './alert-queues.js';
import { PriceDropAlertsService } from './price-drop-alerts.service.js';
import { SavedSearchAlertsService } from './saved-search-alerts.service.js';
import { SavedSearchMatchingService } from './saved-search-matching.service.js';

const RETRIES = { attempts: 8, backoff: { type: 'exponential', delay: 5_000 } } as const;

/** The jobs of the in-app alerts (Step 13): matching, batched saved-search alerts, price drops. */
@Injectable()
export class AlertsProcessor implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly queues: QueueService,
    private readonly matching: SavedSearchMatchingService,
    private readonly alerts: SavedSearchAlertsService,
    private readonly priceDrops: PriceDropAlertsService,
  ) {}

  /** Retries for the jobs the outbox relay and the scheduler add (they start after this). */
  onModuleInit(): void {
    this.queues.setJobDefaults(SAVED_SEARCH_MATCHING_QUEUE, RETRIES);
    this.queues.setJobDefaults(SAVED_SEARCH_ALERTS_QUEUE, RETRIES);
    this.queues.setJobDefaults(PRICE_DROP_ALERTS_QUEUE, RETRIES);
  }

  async onApplicationBootstrap(): Promise<void> {
    this.queues.createWorker(
      SAVED_SEARCH_MATCHING_QUEUE,
      async (job: Job<OutboxEventMessage>) => {
        if (job.name !== ListingOutboxEvent.Published || job.data.aggregateType !== 'listing') {
          throw new Error(`Unknown job ${job.name} (${job.data.aggregateType})`);
        }
        return this.matching.match(job.data.aggregateId);
      },
      { concurrency: 4 },
    );

    this.queues.createWorker(
      SAVED_SEARCH_ALERTS_QUEUE,
      async (job: Job<SavedSearchAlertJobData | Record<string, never>>) => {
        if (job.name === SWEEP_SAVED_SEARCH_ALERTS_JOB) return this.alerts.sweep();
        if (job.name === SEND_SAVED_SEARCH_ALERT_JOB && 'savedSearchId' in job.data) {
          return this.alerts.send(job.data.savedSearchId);
        }
        throw new Error(`Unknown job ${job.name}`);
      },
      { concurrency: 8 },
    );

    this.queues.createWorker(
      PRICE_DROP_ALERTS_QUEUE,
      async (job: Job<OutboxEventMessage>) => {
        if (job.name !== ListingOutboxEvent.Updated || job.data.aggregateType !== 'listing') {
          throw new Error(`Unknown job ${job.name} (${job.data.aggregateType})`);
        }
        return this.priceDrops.handle(job.data.aggregateId, job.data.payload);
      },
      { concurrency: 4 },
    );

    await this.queues.queue(SAVED_SEARCH_ALERTS_QUEUE).upsertJobScheduler(
      SWEEP_SAVED_SEARCH_ALERTS_JOB,
      { every: 60 * 60_000 },
      {
        name: SWEEP_SAVED_SEARCH_ALERTS_JOB,
        opts: { attempts: 1, removeOnComplete: 30, removeOnFail: 100 },
      },
    );
  }
}
