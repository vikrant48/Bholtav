import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  type Database,
  eq,
  gt,
  gte,
  inArray,
  outboxEvents,
  savedSearches,
} from '@bholtav/db';
import { DATABASE } from '../database/database.module.js';

/** What the saved-searches (percolator) index needs of one saved search. */
export interface SavedSearchIndexRow {
  readonly id: string;
  readonly userId: string;
  readonly alertsEnabled: boolean;
  /** `saved_searches.search_params`: the resolved filters (checked before use). */
  readonly searchParams: Record<string, unknown>;
  readonly updatedAt: Date;
}

/** An outbox event about a saved search (reindex catch-up pages by event ID). */
export interface SavedSearchChange {
  readonly eventId: string;
  readonly savedSearchId: string;
}

/**
 * The smallest UUID v7 that `uuid_generate_v7()` can produce at or after `time`: its first 48 bits
 * are the Unix time in milliseconds, so outbox events since a time are an index range on the
 * primary key (the table has no index on `created_at`).
 */
export function uuidV7LowerBound(time: Date): string {
  const hex = Math.max(0, Math.floor(time.getTime())).toString(16).padStart(12, '0').slice(-12);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-0000-0000-000000000000`;
}

/**
 * Reads saved searches for the percolator index. Always from the primary: an outbox event is
 * handled right after its transaction commits, and a replica may not have it yet.
 */
@Injectable()
export class SavedSearchIndexRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /** The saved searches that still exist (missing IDs are left out). */
  async load(ids: readonly string[]): Promise<Map<string, SavedSearchIndexRow>> {
    if (ids.length === 0) return new Map();
    const rows = await this.database.primary
      .select({
        id: savedSearches.id,
        userId: savedSearches.userId,
        alertsEnabled: savedSearches.alertsEnabled,
        searchParams: savedSearches.searchParams,
        updatedAt: savedSearches.updatedAt,
      })
      .from(savedSearches)
      .where(inArray(savedSearches.id, [...ids]));
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** Up to `limit` IDs of saved searches with alerts on, in ID order after `afterId`. */
  async enabledIdsAfter(afterId: string | null, limit: number): Promise<string[]> {
    const enabled = eq(savedSearches.alertsEnabled, true);
    const rows = await this.database.primary
      .select({ id: savedSearches.id })
      .from(savedSearches)
      .where(afterId === null ? enabled : and(enabled, gt(savedSearches.id, afterId)))
      .orderBy(asc(savedSearches.id))
      .limit(limit);
    return rows.map((row) => row.id);
  }

  /**
   * Up to `limit` saved-search events recorded at or after `since`, after the event `afterEventId`
   * (event ID order). Covers creations, changes and deletions made while a reindex was running:
   * `updated_at` alone would miss deleted rows.
   */
  async changesSince(
    since: Date,
    afterEventId: string | null,
    limit: number,
  ): Promise<SavedSearchChange[]> {
    const rows = await this.database.primary
      .select({ eventId: outboxEvents.id, savedSearchId: outboxEvents.aggregateId })
      .from(outboxEvents)
      .where(
        and(
          afterEventId === null
            ? gte(outboxEvents.id, uuidV7LowerBound(since))
            : gt(outboxEvents.id, afterEventId),
          eq(outboxEvents.aggregateType, 'saved_search'),
        ),
      )
      .orderBy(asc(outboxEvents.id))
      .limit(limit);
    return rows;
  }
}
