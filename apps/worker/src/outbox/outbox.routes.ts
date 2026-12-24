import {
  ChatOutboxEvent,
  ListingOutboxEvent,
  MediaOutboxEvent,
  ModerationOutboxEvent,
  OfferOutboxEvent,
  OrderOutboxEvent,
  ReviewOutboxEvent,
  SavedSearchOutboxEvent,
  TrustOutboxEvent,
} from '@bholtav/db';
import { PRICE_DROP_ALERTS_QUEUE, SAVED_SEARCH_MATCHING_QUEUE } from '../alerts/alert-queues.js';
import { CHAT_EVENTS_QUEUE, CHAT_SYSTEM_MESSAGES_QUEUE } from '../chat/chat-queues.js';
import { LISTING_MODERATION_QUEUE } from '../listings/listings.processor.js';
import { MODERATION_ALERTS_QUEUE, USER_SANCTIONS_QUEUE } from '../moderation/moderation-queues.js';
import { OFFER_EVENTS_QUEUE, OFFER_LISTING_EVENTS_QUEUE } from '../offers/offer-queues.js';
import { ORDER_EVENTS_QUEUE } from '../orders/order-queues.js';
import { SAVED_SEARCH_INDEXING_QUEUE } from '../search/saved-search-indexing.processor.js';
import { SEARCH_INDEXING_QUEUE } from '../search/search.processor.js';
import { REVIEW_EVENTS_QUEUE } from '../trust/trust-queues.js';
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
  // is matched against saved searches. Step 19: an edit of a live listing is moderated again.
  [ListingOutboxEvent.Updated]: [
    SEARCH_INDEXING_QUEUE,
    PRICE_DROP_ALERTS_QUEUE,
    LISTING_MODERATION_QUEUE,
  ],
  [ListingOutboxEvent.Published]: [SEARCH_INDEXING_QUEUE, SAVED_SEARCH_MATCHING_QUEUE],
  // Step 19: a rejected (possibly live) or removed listing ends its bargaining and alerts the
  // seller; a reservation of a removed listing ends "cancelled by moderation".
  [ListingOutboxEvent.Rejected]: [
    SEARCH_INDEXING_QUEUE,
    OFFER_LISTING_EVENTS_QUEUE,
    MODERATION_ALERTS_QUEUE,
  ],
  [ListingOutboxEvent.Removed]: [
    SEARCH_INDEXING_QUEUE,
    OFFER_LISTING_EVENTS_QUEUE,
    MODERATION_ALERTS_QUEUE,
  ],
  // Step 14: the chats about a sold or removed listing get a system notice.
  // Step 15: a sold, removed or expired listing ends its open negotiations and its reservation.
  [ListingOutboxEvent.Sold]: [
    SEARCH_INDEXING_QUEUE,
    CHAT_SYSTEM_MESSAGES_QUEUE,
    OFFER_LISTING_EVENTS_QUEUE,
  ],
  [ListingOutboxEvent.Expired]: [SEARCH_INDEXING_QUEUE, OFFER_LISTING_EVENTS_QUEUE],
  [ListingOutboxEvent.Renewed]: [SEARCH_INDEXING_QUEUE],
  // Step 19: the alerts queue ignores it unless the listing was removed by moderation.
  [ListingOutboxEvent.Archived]: [
    SEARCH_INDEXING_QUEUE,
    CHAT_SYSTEM_MESSAGES_QUEUE,
    OFFER_LISTING_EVENTS_QUEUE,
    MODERATION_ALERTS_QUEUE,
  ],
  [ListingOutboxEvent.DraftDeleted]: [],
  // The saved-searches percolator index reads the current row for every change.
  [SavedSearchOutboxEvent.Created]: [SAVED_SEARCH_INDEXING_QUEUE],
  [SavedSearchOutboxEvent.Updated]: [SAVED_SEARCH_INDEXING_QUEUE],
  [SavedSearchOutboxEvent.Deleted]: [SAVED_SEARCH_INDEXING_QUEUE],
  // Step 14: a member sent a chat message (Step 16: batched push to the recipient).
  [ChatOutboxEvent.MessageCreated]: [CHAT_EVENTS_QUEUE],
  // Step 15: bargaining events (Step 16: notification center rows + push); live updates are
  // broadcast by the API / worker right after the commit.
  [OfferOutboxEvent.NegotiationStarted]: [OFFER_EVENTS_QUEUE],
  [OfferOutboxEvent.OfferCountered]: [OFFER_EVENTS_QUEUE],
  [OfferOutboxEvent.OfferAccepted]: [OFFER_EVENTS_QUEUE],
  [OfferOutboxEvent.NegotiationClosed]: [OFFER_EVENTS_QUEUE],
  [OfferOutboxEvent.ReservationEnded]: [OFFER_EVENTS_QUEUE],
  // Step 17: order changes (notification center rows + push; backup buyers when a cancelled order
  // made the listing available). Chat notices are written in the transaction of the change.
  [OrderOutboxEvent.Created]: [ORDER_EVENTS_QUEUE],
  [OrderOutboxEvent.Paid]: [ORDER_EVENTS_QUEUE],
  [OrderOutboxEvent.PaymentFailed]: [ORDER_EVENTS_QUEUE],
  [OrderOutboxEvent.HandedOver]: [ORDER_EVENTS_QUEUE],
  [OrderOutboxEvent.MarkedCompleted]: [ORDER_EVENTS_QUEUE],
  // Step 18: a completed order asks both members to rate it and recomputes their Trust Scores.
  [OrderOutboxEvent.Completed]: [ORDER_EVENTS_QUEUE, REVIEW_EVENTS_QUEUE],
  [OrderOutboxEvent.Disputed]: [ORDER_EVENTS_QUEUE],
  [OrderOutboxEvent.Refunded]: [ORDER_EVENTS_QUEUE],
  [OrderOutboxEvent.Cancelled]: [ORDER_EVENTS_QUEUE],
  // Step 18: the KYC status decides the `id_verified` badge (Trust Score recompute).
  // Step 20: the seller is told when the account is activated or needs clarification (order
  // events queue: `payout.activated` / `payout.needs_clarification`, once per status change).
  [OrderOutboxEvent.PayoutAccountUpdated]: [REVIEW_EVENTS_QUEUE, ORDER_EVENTS_QUEUE],
  // Step 18: reviews recompute the reviewee's Trust Score; a revealed review notifies them.
  [ReviewOutboxEvent.Created]: [REVIEW_EVENTS_QUEUE],
  [ReviewOutboxEvent.Revealed]: [REVIEW_EVENTS_QUEUE],
  // Step 18: a changed Trust Score re-indexes the seller's active listings (`sellerTrustScore`).
  [TrustOutboxEvent.ScoreChanged]: [SEARCH_INDEXING_QUEUE],
  // Step 19: moderation. Reports and new cases have no consumer: moderators are not alerted; the
  // admin panel's dashboard and navigation show live open counts instead (Step 20 decision).
  [ModerationOutboxEvent.ReportCreated]: [],
  [ModerationOutboxEvent.CaseOpened]: [],
  // Upheld (or dismissed) reports change the reported users' Trust Scores.
  [ModerationOutboxEvent.CaseResolved]: [REVIEW_EVENTS_QUEUE],
  // Search keeps only active sellers' listings; the Trust Score follows the account status.
  [ModerationOutboxEvent.UserSuspended]: [SEARCH_INDEXING_QUEUE, REVIEW_EVENTS_QUEUE],
  [ModerationOutboxEvent.UserUnsuspended]: [SEARCH_INDEXING_QUEUE, REVIEW_EVENTS_QUEUE],
  // Step 20: a ban works like a suspension for search and the Trust Score; the user-sanctions
  // queue removes any listing of the banned user still live (the API's ban removes them in its
  // transaction, each with `listing.removed`). An unban restores nothing but the search re-sync.
  [ModerationOutboxEvent.UserBanned]: [
    SEARCH_INDEXING_QUEUE,
    REVIEW_EVENTS_QUEUE,
    USER_SANCTIONS_QUEUE,
  ],
  [ModerationOutboxEvent.UserUnbanned]: [SEARCH_INDEXING_QUEUE, REVIEW_EVENTS_QUEUE],
  // A hidden review no longer counts for the reviewee's Trust Score.
  [ModerationOutboxEvent.ReviewHidden]: [REVIEW_EVENTS_QUEUE],
};

/** Injection token for the routes (tests provide their own). */
export const OUTBOX_ROUTES_TOKEN = Symbol('OUTBOX_ROUTES');
