import type { ListingStatus } from '@bholtav/shared-types';
import type { Db, Tx } from './client.js';
import { enqueueOutboxEvent } from './outbox.js';

/**
 * Outbox events about listings (brief §4: every change is an event). Written by the API and the
 * worker in the transaction that makes the change; routes in apps/worker/src/outbox/outbox.routes.ts.
 *
 * Payload: `{ listingId, sellerId, status, previousStatus, ... }` (see each event). Payloads never
 * contain the exact location or the hidden minimum price: consumers that need listing data read it.
 */
export const ListingOutboxEvent = {
  /** A draft was started. */
  DraftCreated: 'listing.draft_created',
  /** The seller changed fields. Extra: `fields` (names), `previousPricePaise`, `pricePaise`. */
  Updated: 'listing.updated',
  /** Sent to review (automatic moderation picks it up). */
  Submitted: 'listing.submitted',
  /** Moderation approved it: it is live. */
  Published: 'listing.published',
  /** Moderation rejected it. Extra: `reason`. */
  Rejected: 'listing.rejected',
  /**
   * A moderator removed it (Step 19; `previousStatus` pending_review, active or reserved).
   * Extra: `reason` (the category-level `moderation.*` code the seller sees).
   */
  Removed: 'listing.removed',
  /** The seller marked it sold. */
  Sold: 'listing.sold',
  /** Its active time ran out. */
  Expired: 'listing.expired',
  /** The seller renewed it. Extra: `expiresAt`. */
  Renewed: 'listing.renewed',
  /** The seller deleted a published listing (or the account was deleted). */
  Archived: 'listing.archived',
  /** The seller deleted a draft (the row is gone). */
  DraftDeleted: 'listing.draft_deleted',
} as const;
export type ListingOutboxEventType = (typeof ListingOutboxEvent)[keyof typeof ListingOutboxEvent];

export interface ListingEventSubject {
  readonly id: string;
  readonly sellerId: string;
  readonly status: ListingStatus;
}

/** Records a listing event in the outbox (call it inside the transaction of the change). */
export function enqueueListingEvent(
  db: Db | Tx,
  eventType: ListingOutboxEventType,
  listing: ListingEventSubject,
  previousStatus: ListingStatus | null,
  extra: Record<string, unknown> = {},
): Promise<string> {
  return enqueueOutboxEvent(db, {
    aggregateType: 'listing',
    aggregateId: listing.id,
    eventType,
    payload: {
      ...extra,
      listingId: listing.id,
      sellerId: listing.sellerId,
      status: listing.status,
      previousStatus,
    },
  });
}

/*
 * Redis keys shared by the API and the worker (both use REDIS_KEY_PREFIX).
 */

/** Cached public view of a listing (`PublicListing` without distance). */
export function publicListingCacheKey(listingId: string): string {
  return `listing:v1:public:${listingId}`;
}

/** Hash listingId → views not yet written to the database (the API increments it). */
export const LISTING_VIEWS_PENDING_KEY = 'listing-views:pending';
/** The batch the worker is writing to the database (renamed from the pending hash). */
export const LISTING_VIEWS_FLUSHING_KEY = 'listing-views:flushing';
/** Held by the worker while it writes view counts (one writer at a time). */
export const LISTING_VIEWS_LOCK_KEY = 'listing-views:lock';
/** Marks that a viewer was counted for a listing (views are counted once per viewer per window). */
export function listingViewerKey(listingId: string, viewerHash: string): string {
  return `listing-viewed:${listingId}:${viewerHash}`;
}
