import { Inject, Injectable } from '@nestjs/common';
import { enqueueReviewEvent, ReviewOutboxEvent } from '@bholtav/db';
import { ENV, type Env } from '../config/env.js';
import { TrustRepository } from './trust.repository.js';

/** Batches per run; the next run (an hour later) continues. */
const MAX_BATCHES_PER_RUN = 50;

/**
 * The hourly `review-reveal` job (Step 18, double-blind reviews): a review stays hidden until both
 * members rated (the API reveals both then) or the order's review window ended
 * (`completed_at + review_window_days`). This reveals the second kind: in batches of
 * `TRUST_BATCH_SIZE`, each batch in one transaction that sets `visible_at` and writes one
 * `review.revealed` event per review (trust-score recompute + `review.received` notification).
 *
 * Idempotent: only hidden reviews are touched, so a second run reveals nothing more. Reviews locked
 * by the API are skipped (`SKIP LOCKED`) and revealed by the next run.
 */
@Injectable()
export class ReviewRevealService {
  constructor(
    private readonly repository: TrustRepository,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Returns how many reviews became visible. */
  async run(): Promise<{ revealed: number }> {
    const limit = this.env.TRUST_BATCH_SIZE;
    let revealed = 0;
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
      const count = await this.repository.primary.transaction(async (tx) => {
        const rows = await this.repository.revealDueReviews(tx, limit);
        for (const row of rows) {
          await enqueueReviewEvent(tx, ReviewOutboxEvent.Revealed, row);
        }
        return rows.length;
      });
      revealed += count;
      if (count < limit) break;
    }
    return { revealed };
  }
}
