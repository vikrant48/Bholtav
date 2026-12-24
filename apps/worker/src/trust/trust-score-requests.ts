import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { QueueService } from '../queue/queue.service.js';
import {
  COMPUTE_TRUST_SCORE_JOB,
  TRUST_SCORE_QUEUE,
  type TrustScoreJobData,
  trustScoreJobId,
} from './trust-queues.js';

/**
 * Asks for Trust Score recomputes (Step 18). One job per user (`trust-<userId>`), delayed by
 * `TRUST_SCORE_DELAY_SECONDS`: further requests for the same user while it waits are dropped by
 * BullMQ, so a burst (an order completed, then two reviews) leads to one recompute. Finished jobs
 * are removed at once (queue defaults set by `TrustProcessor`), so the next request adds a new job.
 *
 * Known gap: a request that arrives while the user's job is RUNNING is dropped too; the change is
 * picked up by the next request or the nightly refresh.
 */
@Injectable()
export class TrustScoreRequests {
  constructor(
    private readonly queues: QueueService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Queues a recompute for each user (duplicates and empty IDs are ignored). */
  async request(userIds: readonly string[]): Promise<number> {
    const unique = [...new Set(userIds.filter((id) => id.length > 0))];
    if (unique.length === 0) return 0;
    const delay = this.env.TRUST_SCORE_DELAY_SECONDS * 1000;
    await this.queues.queue(TRUST_SCORE_QUEUE).addBulk(
      unique.map((userId) => {
        const data: TrustScoreJobData = { userId };
        return {
          name: COMPUTE_TRUST_SCORE_JOB,
          data,
          opts: { jobId: trustScoreJobId(userId), ...(delay > 0 ? { delay } : {}) },
        };
      }),
    );
    return unique.length;
  }
}
