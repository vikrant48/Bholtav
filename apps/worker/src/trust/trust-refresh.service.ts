import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { TrustScoreRequests } from './trust-score-requests.js';
import { TrustRepository } from './trust.repository.js';

/**
 * The nightly `trust-score-refresh` job (Step 18): account age and response time drift without any
 * event, so users active in the last 180 days whose score is missing or older than 24 hours get a
 * recompute. Users are listed in keyset batches (ID order) of `TRUST_BATCH_SIZE`, and each batch
 * becomes `trust-score` jobs (deduplicated per user like every other request).
 */
@Injectable()
export class TrustRefreshService {
  constructor(
    private readonly repository: TrustRepository,
    private readonly requests: TrustScoreRequests,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Returns how many recomputes were requested. */
  async run(): Promise<{ requested: number }> {
    const limit = this.env.TRUST_BATCH_SIZE;
    let after: string | null = null;
    let requested = 0;
    for (;;) {
      const ids = await this.repository.staleActiveUsers(after, limit);
      requested += await this.requests.request(ids);
      if (ids.length < limit) break;
      after = ids[ids.length - 1] ?? null;
      if (after === null) break;
    }
    return { requested };
  }
}
