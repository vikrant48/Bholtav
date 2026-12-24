import { Injectable } from '@nestjs/common';
import { enqueueTrustScoreChanged } from '@bholtav/db';
import { computeTrustScore } from '@bholtav/validation';
import { toTrustScoreInput, toUserTrustRow, trustChanged } from './trust-inputs.js';
import { TrustRepository } from './trust.repository.js';

/** What one recompute did. */
export type TrustScoreOutcome =
  | { readonly status: 'missing' | 'deleted' }
  | {
      readonly status: 'saved';
      readonly score: number;
      readonly badges: readonly string[];
      /** Score, "New" state or badges changed (`trust.score_changed` written). */
      readonly changed: boolean;
    };

/**
 * Recomputes one user's Trust Score (Step 18): gathers the inputs (verifications, visible reviews
 * received, completed deals, median first reply as a seller, account age, upheld reports), runs
 * `computeTrustScore` and stores the result in `user_trust`. When the score, the "New" state or
 * the badges changed, `trust.score_changed` is written in the same transaction; search re-indexes
 * the user's active listings from it (`sellerTrustScore`).
 *
 * Idempotent: running it again with unchanged data rewrites the same values and announces nothing.
 * A deleted account loses its row (account deletion keeps the reviews it wrote).
 */
@Injectable()
export class TrustScoreService {
  constructor(private readonly repository: TrustRepository) {}

  async recompute(userId: string, now = new Date()): Promise<TrustScoreOutcome> {
    const facts = await this.repository.facts(userId);
    if (facts === undefined) return { status: 'missing' };
    if (facts.status === 'deleted') {
      await this.repository.deleteTrust(userId);
      return { status: 'deleted' };
    }
    const [response, upheldReports] = await Promise.all([
      this.repository.responseTime(userId),
      this.repository.upheldReports(userId),
    ]);
    const input = toTrustScoreInput(facts, response, upheldReports);
    const result = computeTrustScore(input, now);
    const row = toUserTrustRow(userId, input, result, now);

    const changed = await this.repository.primary.transaction(async (tx) => {
      const previous = await this.repository.lockTrust(tx, userId);
      await this.repository.upsertTrust(tx, row);
      const isChanged = trustChanged(previous, result);
      if (isChanged) {
        await enqueueTrustScoreChanged(tx, {
          userId,
          score: result.score,
          previousScore: previous?.score ?? null,
        });
      }
      return isChanged;
    });
    return { status: 'saved', score: result.score, badges: result.badges, changed };
  }
}
