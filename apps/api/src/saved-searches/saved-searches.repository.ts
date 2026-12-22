import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  type Database,
  type Db,
  desc,
  eq,
  type NewSavedSearch,
  type SavedSearch as SavedSearchRow,
  savedSearches,
  sql,
  type Tx,
} from '@bholtav/db';
import { MAX_SAVED_SEARCH_NEW_MATCH_COUNT } from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';

/** A saved search with its "N new" count. */
export interface SavedSearchRecord {
  readonly search: SavedSearchRow;
  readonly newMatchCount: number;
}

/**
 * Matching listings published since the user last opened the search and still live, counted up to
 * MAX_SAVED_SEARCH_NEW_MATCH_COUNT (the clients show "99+"), so the count stays cheap.
 *
 * The outer columns are written with their table name on purpose: in a single-table select Drizzle
 * renders `${savedSearches.id}` as a bare `"id"`, which inside this subquery means `l.id`.
 */
const newMatchCount = sql<number>`(
  SELECT count(*)::int FROM (
    SELECT 1 FROM saved_search_matches m
    JOIN listings l ON l.id = m.listing_id
    WHERE m.saved_search_id = saved_searches.id
      AND m.matched_at > saved_searches.last_seen_at
      AND l.status = 'active'
    LIMIT ${MAX_SAVED_SEARCH_NEW_MATCH_COUNT}
  ) recent
)`;

/** Saved searches (Step 13). Every query is scoped to one user. */
@Injectable()
export class SavedSearchesRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  /** The user's saved searches, newest first. */
  async list(userId: string): Promise<SavedSearchRecord[]> {
    return this.database.primary
      .select({ search: savedSearches, newMatchCount })
      .from(savedSearches)
      .where(eq(savedSearches.userId, userId))
      .orderBy(desc(savedSearches.createdAt), desc(savedSearches.id));
  }

  async find(
    executor: Db | Tx,
    userId: string,
    id: string,
  ): Promise<SavedSearchRecord | undefined> {
    const [row] = await executor
      .select({ search: savedSearches, newMatchCount })
      .from(savedSearches)
      .where(and(eq(savedSearches.id, id), eq(savedSearches.userId, userId)));
    return row;
  }

  /** The user's saved search, locked for a change. Other users' searches are never returned. */
  async lockOwned(tx: Tx, userId: string, id: string): Promise<SavedSearchRow | undefined> {
    const [row] = await tx
      .select()
      .from(savedSearches)
      .where(and(eq(savedSearches.id, id), eq(savedSearches.userId, userId)))
      .for('update');
    return row;
  }

  async hasParams(tx: Tx, userId: string, paramsHash: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: savedSearches.id })
      .from(savedSearches)
      .where(and(eq(savedSearches.userId, userId), eq(savedSearches.paramsHash, paramsHash)));
    return row !== undefined;
  }

  async count(tx: Tx, userId: string): Promise<number> {
    const [row] = await tx
      .select({ value: count() })
      .from(savedSearches)
      .where(eq(savedSearches.userId, userId));
    return row?.value ?? 0;
  }

  async insert(tx: Tx, values: NewSavedSearch): Promise<SavedSearchRow> {
    const [row] = await tx.insert(savedSearches).values(values).returning();
    if (row === undefined) throw new Error('saved search insert returned no row');
    return row;
  }

  async update(
    tx: Tx,
    id: string,
    values: Partial<Pick<NewSavedSearch, 'name' | 'alertsEnabled'>>,
  ): Promise<void> {
    await tx
      .update(savedSearches)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(savedSearches.id, id));
  }

  /** Deletes the user's saved search; returns it, or undefined if there was none. */
  async delete(tx: Tx, userId: string, id: string): Promise<SavedSearchRow | undefined> {
    const [row] = await tx
      .delete(savedSearches)
      .where(and(eq(savedSearches.id, id), eq(savedSearches.userId, userId)))
      .returning();
    return row;
  }

  /** "Opened now": later matches count as new. False if the user has no such search. */
  async markSeen(userId: string, id: string): Promise<boolean> {
    const rows = await this.database.primary
      .update(savedSearches)
      .set({ lastSeenAt: sql`now()` })
      .where(and(eq(savedSearches.id, id), eq(savedSearches.userId, userId)))
      .returning({ id: savedSearches.id });
    return rows.length > 0;
  }

  /**
   * Account deletion: deletes every saved search of the user and returns them (their matches go
   * with them). TODO(DPDP export): include the user's saved searches in the data export.
   */
  async deleteAllOf(tx: Tx, userId: string): Promise<SavedSearchRow[]> {
    return tx.delete(savedSearches).where(eq(savedSearches.userId, userId)).returning();
  }
}
