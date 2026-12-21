import { Inject, Injectable } from '@nestjs/common';
import { type Database, sql } from '@bholtav/db';
import { DATABASE } from '../database/database.module.js';

/**
 * Deletes of the daily clean-up, one batch per statement: each is a short transaction, so the
 * clean-up never holds many locks or a long-running snapshot.
 */
@Injectable()
export class MaintenanceRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /** Deletes up to `limit` recently-viewed rows older than `days`. Returns how many. */
  async deleteOldRecentlyViewed(days: number, limit: number): Promise<number> {
    const result = await this.database.primary.execute(sql`
      DELETE FROM recently_viewed r
      USING (
        SELECT user_id, listing_id FROM recently_viewed
        WHERE viewed_at < now() - make_interval(days => ${days}::int)
        LIMIT ${limit}
      ) old
      WHERE r.user_id = old.user_id AND r.listing_id = old.listing_id`);
    return result.rowCount ?? 0;
  }

  /** Deletes up to `limit` saved-search matches alerted about more than `days` ago. */
  async deleteOldSavedSearchMatches(days: number, limit: number): Promise<number> {
    const result = await this.database.primary.execute(sql`
      DELETE FROM saved_search_matches m
      USING (
        SELECT saved_search_id, listing_id FROM saved_search_matches
        WHERE notified_at < now() - make_interval(days => ${days}::int)
        LIMIT ${limit}
      ) old
      WHERE m.saved_search_id = old.saved_search_id AND m.listing_id = old.listing_id`);
    return result.rowCount ?? 0;
  }
}
