import { Inject, Injectable, Logger } from '@nestjs/common';
import { RECENTLY_VIEWED_RETENTION_DAYS } from '@bholtav/validation';
import { ENV, type Env } from '../config/env.js';
import { MaintenanceRepository } from './maintenance.repository.js';

/** Batches per table and run (the next daily run continues), so one job stays bounded. */
const MAX_BATCHES_PER_RUN = 200;

export interface AlertDataCleanupResult {
  readonly recentlyViewed: number;
  readonly savedSearchMatches: number;
}

/**
 * Daily clean-up of Step 13 data: recently viewed listings older than
 * RECENTLY_VIEWED_RETENTION_DAYS (user decision: kept 90 days), and saved-search matches that were
 * alerted about more than SAVED_SEARCH_MATCH_RETENTION_DAYS ago.
 *
 * Old notifications are not deleted here: the table is partitioned by month and the daily
 * partition job drops partitions older than NOTIFICATION_RETENTION_DAYS (Step 16); reads filter on
 * the 90-day retention, so rows of a partially expired month are never listed.
 */
@Injectable()
export class AlertDataCleanupService {
  private readonly logger = new Logger('AlertDataCleanup');

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly repository: MaintenanceRepository,
  ) {}

  async run(): Promise<AlertDataCleanupResult> {
    const batch = this.env.CLEANUP_BATCH_SIZE;
    const recentlyViewed = await this.deleteInBatches(() =>
      this.repository.deleteOldRecentlyViewed(RECENTLY_VIEWED_RETENTION_DAYS, batch),
    );
    const savedSearchMatches = await this.deleteInBatches(() =>
      this.repository.deleteOldSavedSearchMatches(
        this.env.SAVED_SEARCH_MATCH_RETENTION_DAYS,
        batch,
      ),
    );
    if (recentlyViewed + savedSearchMatches > 0) {
      this.logger.log(
        `Deleted ${String(recentlyViewed)} old recently-viewed rows and ` +
          `${String(savedSearchMatches)} old saved-search matches`,
      );
    }
    return { recentlyViewed, savedSearchMatches };
  }

  private async deleteInBatches(deleteBatch: () => Promise<number>): Promise<number> {
    let total = 0;
    for (let i = 0; i < MAX_BATCHES_PER_RUN; i += 1) {
      const deleted = await deleteBatch();
      total += deleted;
      if (deleted < this.env.CLEANUP_BATCH_SIZE) break;
    }
    return total;
  }
}
