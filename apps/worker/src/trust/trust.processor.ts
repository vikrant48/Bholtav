import { Injectable, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import type { OutboxEventMessage } from '@bholtav/db';
import type { Job } from 'bullmq';
import { QueueService } from '../queue/queue.service.js';
import { REVIEW_QUEUE_EVENT_TYPES, ReviewEventsService } from './review-events.service.js';
import { ReviewRevealService } from './review-reveal.service.js';
import { TrustRefreshService } from './trust-refresh.service.js';
import { TrustScoreService } from './trust-score.service.js';
import {
  COMPUTE_TRUST_SCORE_JOB,
  REVIEW_EVENTS_QUEUE,
  REVIEW_REVEAL_JOB,
  TRUST_MAINTENANCE_QUEUE,
  TRUST_SCORE_QUEUE,
  TRUST_SCORE_REFRESH_JOB,
  type TrustScoreJobData,
} from './trust-queues.js';

const RETRIES = { attempts: 8, backoff: { type: 'exponential', delay: 5_000 } } as const;
/**
 * Recompute jobs are removed as soon as they finish (or finally fail: the failure is logged), so
 * the next request for the same user (`trust-<userId>`) adds a new job instead of being dropped.
 */
const TRUST_SCORE_JOB_DEFAULTS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: true,
  removeOnFail: true,
} as const;
const REPEATING_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 60_000 },
  removeOnComplete: 30,
  removeOnFail: 100,
} as const;

/** Whether a job of the `review-events` queue is an event it handles. */
export function isReviewQueueEvent(job: Pick<Job<OutboxEventMessage>, 'name'>): boolean {
  return REVIEW_QUEUE_EVENT_TYPES.includes(job.name);
}

/**
 * The jobs of reviews + Trust Score (Step 18): the review / order / payout events (recomputes and
 * review notifications), the per-user recomputes, the hourly review reveal (minute 5) and the
 * nightly refresh (02:30 UTC).
 */
@Injectable()
export class TrustProcessor implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly queues: QueueService,
    private readonly events: ReviewEventsService,
    private readonly scores: TrustScoreService,
    private readonly reveal: ReviewRevealService,
    private readonly refresh: TrustRefreshService,
  ) {}

  /** Queue defaults, before any producer uses the queues (the outbox relay starts at bootstrap). */
  onModuleInit(): void {
    this.queues.setJobDefaults(REVIEW_EVENTS_QUEUE, RETRIES);
    this.queues.setJobDefaults(TRUST_SCORE_QUEUE, TRUST_SCORE_JOB_DEFAULTS);
  }

  async onApplicationBootstrap(): Promise<void> {
    this.queues.createWorker(
      REVIEW_EVENTS_QUEUE,
      async (job: Job<OutboxEventMessage>) => {
        if (!isReviewQueueEvent(job)) throw new Error(`Unknown job ${job.name}`);
        return this.events.handle({
          id: job.data.id,
          eventType: job.name,
          payload: job.data.payload,
        });
      },
      { concurrency: 8 },
    );
    this.queues.createWorker(
      TRUST_SCORE_QUEUE,
      async (job: Job<TrustScoreJobData>) => {
        if (job.name !== COMPUTE_TRUST_SCORE_JOB) throw new Error(`Unknown job ${job.name}`);
        return this.scores.recompute(job.data.userId);
      },
      { concurrency: 8 },
    );
    this.queues.createWorker(
      TRUST_MAINTENANCE_QUEUE,
      async (job: Job) => {
        if (job.name === REVIEW_REVEAL_JOB) return this.reveal.run();
        if (job.name === TRUST_SCORE_REFRESH_JOB) return this.refresh.run();
        throw new Error(`Unknown job ${job.name}`);
      },
      // One run at a time: two reveal runs would only skip each other's locked rows.
      { concurrency: 1 },
    );
    const queue = this.queues.queue(TRUST_MAINTENANCE_QUEUE);
    await queue.upsertJobScheduler(
      REVIEW_REVEAL_JOB,
      { pattern: '5 * * * *', tz: 'UTC' },
      { name: REVIEW_REVEAL_JOB, opts: REPEATING_JOB_OPTIONS },
    );
    await queue.upsertJobScheduler(
      TRUST_SCORE_REFRESH_JOB,
      { pattern: '30 2 * * *', tz: 'UTC' },
      { name: TRUST_SCORE_REFRESH_JOB, opts: REPEATING_JOB_OPTIONS },
    );
  }
}
