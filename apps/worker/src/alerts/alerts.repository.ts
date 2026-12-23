import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  type Database,
  eq,
  favorites,
  gt,
  inArray,
  listings,
  type NotificationTypeValue,
  notifications,
  savedSearches,
  type SQL,
  sql,
  type Tx,
} from '@bholtav/db';
import type { ListingStatus } from '@bholtav/shared-types';
import { DATABASE } from '../database/database.module.js';
import type { ClaimedMatch } from './alert-data.js';

/** A saved search whose alert job should run after `delayMs` (0: now). */
export interface DueSavedSearchAlert {
  readonly savedSearchId: string;
  readonly delayMs: number;
}

/** A saved search locked by the alert job. */
export interface LockedSavedSearch {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly alertsEnabled: boolean;
  /** Time left until the alert window since the last alert ends (0: an alert may go now). */
  readonly windowDelayMs: number;
}

/** The listing a price-drop event is about. */
export interface PriceDropListing {
  readonly id: string;
  readonly sellerId: string;
  /** Null only for incomplete drafts. */
  readonly title: string | null;
  readonly status: ListingStatus;
  readonly pricePaise: number | null;
}

/** One favourite in a price-drop batch. */
export interface PriceDropCandidate {
  readonly userId: string;
  /** The price the user knew: of the last price-drop alert, or at save. */
  readonly previousPricePaise: number;
  /** True when this favourite gets an alert now (price below it, interval passed). */
  readonly due: boolean;
}

/** A listing a saved search may still alert about: active, from an active seller. */
const AVAILABLE_LISTING = sql`l.status = 'active' AND u.status = 'active'`;

function uuidList(ids: readonly string[]): SQL {
  return sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
}

/** Milliseconds until `last_alerted_at + window` (0 when it passed or there was no alert). */
function windowDelayMs(windowMinutes: number): SQL<number> {
  return sql<number>`COALESCE(GREATEST(0, CEIL(EXTRACT(EPOCH FROM (
      ${savedSearches.lastAlertedAt} + make_interval(mins => ${windowMinutes}::int) - now()
    )) * 1000)), 0)::float8`;
}

/**
 * Database work of the in-app alerts (Step 13): saved-search matches, "new matches" alerts and
 * price-drop alerts. Always on the primary: jobs run right after the commits that trigger them.
 * Times are compared with the database clock (`now()`), never the worker's.
 */
@Injectable()
export class AlertsRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  // ── Saved-search matching ─────────────────────────────────────────────

  /**
   * Records that `listingId` matched these saved searches (once per search and listing, so a retry
   * or a second publish changes nothing). Searches that are gone, have alerts off or belong to the
   * seller are skipped. Returns every one of these searches with a pending (not yet alerted) match
   * for this listing, new or left by an earlier failed attempt, with the delay its alert must wait.
   */
  async insertMatches(
    listingId: string,
    sellerId: string,
    savedSearchIds: readonly string[],
    windowMinutes: number,
  ): Promise<DueSavedSearchAlert[]> {
    if (savedSearchIds.length === 0) return [];
    const ids = uuidList(savedSearchIds);
    // The outer query sees the table as before the insert (one snapshot): `inserted` adds the new
    // matches, EXISTS the pending ones from an earlier attempt.
    // node-postgres returns numeric/bigint expressions as strings: convert below.
    const result = await this.database.primary.execute<{
      savedSearchId: string;
      delayMs: number | string;
    }>(
      sql`
      WITH inserted AS (
        INSERT INTO saved_search_matches (saved_search_id, listing_id)
        SELECT s.id, ${listingId}::uuid
        FROM saved_searches s
        WHERE s.id IN (${ids}) AND s.alerts_enabled AND s.user_id <> ${sellerId}::uuid
        ON CONFLICT DO NOTHING
        RETURNING saved_search_id
      )
      SELECT ${savedSearches.id} AS "savedSearchId", ${windowDelayMs(windowMinutes)} AS "delayMs"
      FROM ${savedSearches}
      WHERE ${savedSearches.id} IN (SELECT saved_search_id FROM inserted)
        OR (${savedSearches.id} IN (${ids}) AND ${savedSearches.alertsEnabled} AND EXISTS (
          SELECT 1 FROM saved_search_matches m
          WHERE m.saved_search_id = ${savedSearches.id}
            AND m.listing_id = ${listingId}::uuid
            AND m.notified_at IS NULL))
      ORDER BY ${savedSearches.id}`,
    );
    return result.rows.map((row) => ({
      savedSearchId: row.savedSearchId,
      delayMs: Number(row.delayMs),
    }));
  }

  /**
   * Up to `limit` saved searches with pending matches, in ID order after `afterId` (the sweep that
   * re-schedules alert jobs that were lost, e.g. Redis data loss).
   */
  async searchesWithPendingMatches(
    afterId: string | null,
    limit: number,
    windowMinutes: number,
  ): Promise<DueSavedSearchAlert[]> {
    const result = await this.database.primary.execute<{
      savedSearchId: string;
      delayMs: number | string;
    }>(
      sql`
      SELECT ${savedSearches.id} AS "savedSearchId", ${windowDelayMs(windowMinutes)} AS "delayMs"
      FROM (
        SELECT DISTINCT m.saved_search_id
        FROM saved_search_matches m
        WHERE m.notified_at IS NULL
          ${afterId === null ? sql`` : sql`AND m.saved_search_id > ${afterId}::uuid`}
        ORDER BY m.saved_search_id
        LIMIT ${limit}
      ) pending
      JOIN ${savedSearches} ON ${savedSearches.id} = pending.saved_search_id
      ORDER BY ${savedSearches.id}`,
    );
    return result.rows.map((row) => ({
      savedSearchId: row.savedSearchId,
      delayMs: Number(row.delayMs),
    }));
  }

  // ── Saved-search alerts (one transaction per job) ─────────────────────

  /** Locks a saved search for its alert job; undefined when it was deleted. */
  async lockSavedSearch(
    tx: Tx,
    id: string,
    windowMinutes: number,
  ): Promise<LockedSavedSearch | undefined> {
    const [row] = await tx
      .select({
        id: savedSearches.id,
        userId: savedSearches.userId,
        name: savedSearches.name,
        alertsEnabled: savedSearches.alertsEnabled,
        windowDelayMs: windowDelayMs(windowMinutes).mapWith(Number),
      })
      .from(savedSearches)
      .where(eq(savedSearches.id, id))
      .for('update');
    return row;
  }

  /**
   * Marks pending matches as handled without alerting: all of them (`all`, alerts are off), or
   * those whose listing can no longer be shown (`unavailable`: sold, removed, seller suspended).
   * They never alert later. Returns how many.
   */
  async dismissPendingMatches(
    tx: Tx,
    savedSearchId: string,
    which: 'all' | 'unavailable',
  ): Promise<number> {
    const result = await tx.execute(sql`
      UPDATE saved_search_matches m
      SET notified_at = now()
      WHERE m.saved_search_id = ${savedSearchId}::uuid
        AND m.notified_at IS NULL
        ${
          which === 'all'
            ? sql``
            : sql`AND NOT EXISTS (
                SELECT 1 FROM listings l JOIN users u ON u.id = l.seller_id
                WHERE l.id = m.listing_id AND ${AVAILABLE_LISTING})`
        }`);
    return result.rowCount ?? 0;
  }

  /** Whether the saved search has pending matches of listings that can still be shown. */
  async hasAvailablePendingMatches(tx: Tx, savedSearchId: string): Promise<boolean> {
    const result = await tx.execute<{ found: boolean }>(sql`
      SELECT EXISTS (
        SELECT 1
        FROM saved_search_matches m
        JOIN listings l ON l.id = m.listing_id
        JOIN users u ON u.id = l.seller_id
        WHERE m.saved_search_id = ${savedSearchId}::uuid
          AND m.notified_at IS NULL
          AND ${AVAILABLE_LISTING}
      ) AS found`);
    return result.rows[0]?.found === true;
  }

  /**
   * Marks the pending matches of listings that can still be shown as alerted and returns them.
   * The rows are locked by the update, so a match inserted meanwhile is either in this alert or
   * left pending for the next one, never lost.
   */
  async claimAvailablePendingMatches(tx: Tx, savedSearchId: string): Promise<ClaimedMatch[]> {
    const result = await tx.execute<{ listingId: string; title: string; matchedAt: Date | string }>(
      sql`
      UPDATE saved_search_matches m
      SET notified_at = now()
      FROM listings l, users u
      WHERE m.saved_search_id = ${savedSearchId}::uuid
        AND m.notified_at IS NULL
        AND l.id = m.listing_id
        AND u.id = l.seller_id
        AND ${AVAILABLE_LISTING}
      RETURNING m.listing_id AS "listingId", l.title AS "title", m.matched_at AS "matchedAt"`,
    );
    return result.rows.map((row) => ({
      listingId: row.listingId,
      title: row.title,
      matchedAt: row.matchedAt instanceof Date ? row.matchedAt : new Date(row.matchedAt),
    }));
  }

  /** Starts the alert window of a saved search. */
  async markAlerted(tx: Tx, savedSearchId: string): Promise<void> {
    await tx
      .update(savedSearches)
      .set({ lastAlertedAt: sql`now()` })
      .where(eq(savedSearches.id, savedSearchId));
  }

  // ── Price drops ───────────────────────────────────────────────────────

  async findListing(id: string): Promise<PriceDropListing | undefined> {
    const [row] = await this.database.primary
      .select({
        id: listings.id,
        sellerId: listings.sellerId,
        title: listings.title,
        status: listings.status,
        pricePaise: listings.pricePaise,
      })
      .from(listings)
      .where(eq(listings.id, id));
    return row;
  }

  /**
   * Locks the next `limit` favourites of a listing (user ID order after `afterUserId`) and tells
   * which of them are due a price-drop alert at `pricePaise`: below the price the user last knew,
   * the minimum interval since their last alert passed, and not the seller.
   */
  async lockPriceDropBatch(
    tx: Tx,
    input: {
      readonly listingId: string;
      readonly sellerId: string;
      readonly pricePaise: number;
      readonly afterUserId: string | null;
      readonly limit: number;
      readonly minIntervalHours: number;
    },
  ): Promise<PriceDropCandidate[]> {
    const known = sql`COALESCE(${favorites.lastAlertPricePaise}, ${favorites.priceAtSavePaise})`;
    const inListing = eq(favorites.listingId, input.listingId);
    return tx
      .select({
        userId: favorites.userId,
        previousPricePaise: sql<number>`${known}`.mapWith(Number),
        due: sql<boolean>`(
          ${input.pricePaise}::bigint < ${known}
          AND ${favorites.userId} <> ${input.sellerId}::uuid
          AND (${favorites.lastPriceAlertAt} IS NULL
            OR ${favorites.lastPriceAlertAt} <= now() - make_interval(hours => ${input.minIntervalHours}::int))
        )`,
      })
      .from(favorites)
      .where(
        input.afterUserId === null
          ? inListing
          : and(inListing, gt(favorites.userId, input.afterUserId)),
      )
      .orderBy(asc(favorites.userId))
      .limit(input.limit)
      .for('update');
  }

  /** Remembers the price alerted about, so the same drop never alerts twice. */
  async markPriceAlerted(
    tx: Tx,
    listingId: string,
    userIds: readonly string[],
    pricePaise: number,
  ): Promise<void> {
    if (userIds.length === 0) return;
    await tx
      .update(favorites)
      .set({ lastAlertPricePaise: pricePaise, lastPriceAlertAt: sql`now()` })
      .where(and(eq(favorites.listingId, listingId), inArray(favorites.userId, [...userIds])));
  }

  // ── Notifications ─────────────────────────────────────────────────────

  /**
   * Writes in-app alerts (one row each); returns each row's ID with its user. Callers write at most
   * one alert per user per call, so the user identifies the row.
   */
  async insertNotifications(
    tx: Tx,
    rows: readonly {
      readonly userId: string;
      readonly type: NotificationTypeValue;
      readonly data: Readonly<Record<string, unknown>>;
    }[],
  ): Promise<{ id: string; userId: string }[]> {
    if (rows.length === 0) return [];
    return tx
      .insert(notifications)
      .values(rows.map((row) => ({ userId: row.userId, type: row.type, data: { ...row.data } })))
      .returning({ id: notifications.id, userId: notifications.userId });
  }
}
