import { ListingOutboxEvent, MediaOutboxEvent, SavedSearchOutboxEvent } from '@bholtav/db';
import { PRICE_DROP_ALERTS_QUEUE, SAVED_SEARCH_MATCHING_QUEUE } from '../alerts/alert-queues.js';
import { LISTING_MODERATION_QUEUE } from '../listings/listings.processor.js';
import { SAVED_SEARCH_INDEXING_QUEUE } from '../search/saved-search-indexing.processor.js';
import { SEARCH_INDEXING_QUEUE } from '../search/search.processor.js';
import {
  MEDIA_CLEANUP_QUEUE,
  MEDIA_IMAGES_QUEUE,
  MEDIA_VIDEOS_QUEUE,
} from '../media/media.processor.js';

/**
 * Which BullMQ queues receive each outbox event type (fan-out: one job per queue).
 *
 * Every event type a feature produces has an entry. An empty list means "known, no consumer yet"
 * (the event is marked published), e.g. draft events, which never touch the search index.
 * An event type with no entry is marked failed by the relay: an unknown event is a bug,
 * and it must not wait in the table forever.
 */
export type OutboxRoutes = Readonly<Record<string, readonly string[]>>;

export const OUTBOX_ROUTES: OutboxRoutes = {
  [MediaOutboxEvent.ImageUploaded]: [MEDIA_IMAGES_QUEUE],
  [MediaOutboxEvent.Discarded]: [MEDIA_CLEANUP_QUEUE],
  [MediaOutboxEvent.VideoClipRequested]: [MEDIA_VIDEOS_QUEUE],
  [MediaOutboxEvent.VideoAssetUnused]: [MEDIA_CLEANUP_QUEUE],
  [ListingOutboxEvent.Submitted]: [LISTING_MODERATION_QUEUE],
  // Search indexing reads the current row for every change that can add, change or remove an
  // active listing. Drafts are never indexed; `submitted` only moves a draft into review.
  [ListingOutboxEvent.DraftCreated]: [],
  // Step 13: a price change may alert the users who saved the listing; a newly published listing
  // is matched against saved searches.
  [ListingOutboxEvent.Updated]: [SEARCH_INDEXING_QUEUE, PRICE_DROP_ALERTS_QUEUE],
  [ListingOutboxEvent.Published]: [SEARCH_INDEXING_QUEUE, SAVED_SEARCH_MATCHING_QUEUE],
  [ListingOutboxEvent.Rejected]: [SEARCH_INDEXING_QUEUE],
  [ListingOutboxEvent.Sold]: [SEARCH_INDEXING_QUEUE],
  [ListingOutboxEvent.Expired]: [SEARCH_INDEXING_QUEUE],
  [ListingOutboxEvent.Renewed]: [SEARCH_INDEXING_QUEUE],
  [ListingOutboxEvent.Archived]: [SEARCH_INDEXING_QUEUE],
  [ListingOutboxEvent.DraftDeleted]: [],
  // The saved-searches percolator index reads the current row for every change.
  [SavedSearchOutboxEvent.Created]: [SAVED_SEARCH_INDEXING_QUEUE],
  [SavedSearchOutboxEvent.Updated]: [SAVED_SEARCH_INDEXING_QUEUE],
  [SavedSearchOutboxEvent.Deleted]: [SAVED_SEARCH_INDEXING_QUEUE],
};

/** Injection token for the routes (tests provide their own). */
export const OUTBOX_ROUTES_TOKEN = Symbol('OUTBOX_ROUTES');
