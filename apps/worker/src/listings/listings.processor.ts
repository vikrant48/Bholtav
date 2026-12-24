import { Injectable, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { ListingOutboxEvent, type OutboxEventMessage } from '@bholtav/db';
import type { Job } from 'bullmq';
import { QueueService } from '../queue/queue.service.js';
import { ListingExpiryService } from './listing-expiry.service.js';
import { ListingModerationService } from './listing-moderation.service.js';
import { ListingViewsService } from './listing-views.service.js';

/**
 * Queue fed by the outbox relay with `listing.submitted` (review) and, from Step 19,
 * `listing.updated` (re-moderation of edits to live listings). Routes in outbox.routes.ts.
 */
export const LISTING_MODERATION_QUEUE = 'listing-moderation';
/** Queue of the repeating listing jobs. */
export const LISTING_MAINTENANCE_QUEUE = 'listing-maintenance';
/** Repeating jobs on the maintenance queue. */
export const EXPIRE_LISTINGS_JOB = 'expire-listings';
export const FLUSH_LISTING_VIEWS_JOB = 'flush-listing-views';
export const REVIEW_STUCK_LISTINGS_JOB = 'review-stuck-listings';

const RETRIES = { attempts: 5, backoff: { type: 'exponential', delay: 10_000 } } as const;
const REPEATING_JOB_OPTIONS = { attempts: 1, removeOnComplete: 30, removeOnFail: 100 } as const;

function isLastAttempt(job: Job): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

@Injectable()
export class ListingsProcessor implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly queues: QueueService,
    private readonly moderation: ListingModerationService,
    private readonly expiry: ListingExpiryService,
    private readonly views: ListingViewsService,
  ) {}

  /** Retries for the jobs the outbox relay adds (it starts at bootstrap, after this). */
  onModuleInit(): void {
    this.queues.setJobDefaults(LISTING_MODERATION_QUEUE, RETRIES);
  }

  async onApplicationBootstrap(): Promise<void> {
    this.queues.createWorker(
      LISTING_MODERATION_QUEUE,
      async (job: Job<OutboxEventMessage>) => {
        if (job.data.aggregateType !== 'listing') {
          throw new Error(`Unknown job ${job.name} (${job.data.aggregateType})`);
        }
        const options = { finalAttempt: isLastAttempt(job) };
        if (job.name === ListingOutboxEvent.Submitted) {
          return this.moderation.moderate(job.data.aggregateId, new Date(), options);
        }
        if (job.name === ListingOutboxEvent.Updated) {
          return this.moderation.remoderate(
            job.data.aggregateId,
            job.data.payload,
            new Date(),
            options,
          );
        }
        throw new Error(`Unknown job ${job.name} (${job.data.aggregateType})`);
      },
      { concurrency: 4 },
    );

    this.queues.createWorker(
      LISTING_MAINTENANCE_QUEUE,
      async (job: Job) => {
        if (job.name === EXPIRE_LISTINGS_JOB) return this.expiry.expireDue();
        if (job.name === FLUSH_LISTING_VIEWS_JOB) return this.views.flush();
        if (job.name === REVIEW_STUCK_LISTINGS_JOB) return this.moderation.reviewStuck();
        throw new Error(`Unknown job ${job.name}`);
      },
      { concurrency: 1 },
    );

    const maintenance = this.queues.queue(LISTING_MAINTENANCE_QUEUE);
    await maintenance.upsertJobScheduler(
      EXPIRE_LISTINGS_JOB,
      { every: 10 * 60_000 },
      { name: EXPIRE_LISTINGS_JOB, opts: REPEATING_JOB_OPTIONS },
    );
    await maintenance.upsertJobScheduler(
      REVIEW_STUCK_LISTINGS_JOB,
      { every: 5 * 60_000 },
      { name: REVIEW_STUCK_LISTINGS_JOB, opts: REPEATING_JOB_OPTIONS },
    );
    await maintenance.upsertJobScheduler(
      FLUSH_LISTING_VIEWS_JOB,
      { every: 60_000 },
      { name: FLUSH_LISTING_VIEWS_JOB, opts: REPEATING_JOB_OPTIONS },
    );
  }
}
