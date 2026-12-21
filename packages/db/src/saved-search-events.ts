import type { Db, Tx } from './client.js';
import { enqueueOutboxEvent } from './outbox.js';

/**
 * Outbox events about saved searches (Step 13). Written by the API in the transaction that makes
 * the change (and by account deletion, for each of the user's searches); the worker keeps the
 * saved-searches percolator index in step with them (routes in apps/worker/src/outbox).
 *
 * Payload: `{ savedSearchId, userId }`. Consumers read the current row (a missing row or disabled
 * alerts means: remove it from the index).
 */
export const SavedSearchOutboxEvent = {
  Created: 'saved_search.created',
  /** Name or alerts setting changed. */
  Updated: 'saved_search.updated',
  /** The row is gone. */
  Deleted: 'saved_search.deleted',
} as const;
export type SavedSearchOutboxEventType =
  (typeof SavedSearchOutboxEvent)[keyof typeof SavedSearchOutboxEvent];

export interface SavedSearchEventSubject {
  readonly id: string;
  readonly userId: string;
}

/** The payload of every saved-search event. */
export interface SavedSearchEventPayload {
  readonly savedSearchId: string;
  readonly userId: string;
}

/** Records a saved-search event in the outbox (call it inside the transaction of the change). */
export function enqueueSavedSearchEvent(
  db: Db | Tx,
  eventType: SavedSearchOutboxEventType,
  savedSearch: SavedSearchEventSubject,
): Promise<string> {
  const payload: SavedSearchEventPayload = {
    savedSearchId: savedSearch.id,
    userId: savedSearch.userId,
  };
  return enqueueOutboxEvent(db, {
    aggregateType: 'saved_search',
    aggregateId: savedSearch.id,
    eventType,
    payload: { ...payload },
  });
}
