import {
  ChatOutboxEvent,
  ListingOutboxEvent,
  MediaOutboxEvent,
  OfferOutboxEvent,
  SavedSearchOutboxEvent,
} from '@bholtav/db';
import { PRICE_DROP_ALERTS_QUEUE, SAVED_SEARCH_MATCHING_QUEUE } from '../alerts/alert-queues.js';
import { CHAT_EVENTS_QUEUE, CHAT_SYSTEM_MESSAGES_QUEUE } from '../chat/chat-queues.js';
import { OFFER_EVENTS_QUEUE, OFFER_LISTING_EVENTS_QUEUE } from '../offers/offer-queues.js';
import { SAVED_SEARCH_INDEXING_QUEUE } from '../search/saved-search-indexing.processor.js';
import { SEARCH_INDEXING_QUEUE } from '../search/search.processor.js';
import { OUTBOX_ROUTES } from './outbox.routes.js';

describe('OUTBOX_ROUTES', () => {
  it('has a route for every event type the features produce', () => {
    const types = [
      ...Object.values(MediaOutboxEvent),
      ...Object.values(ListingOutboxEvent),
      ...Object.values(SavedSearchOutboxEvent),
      ...Object.values(ChatOutboxEvent),
      ...Object.values(OfferOutboxEvent),
    ];
    for (const type of types) {
      expect(Object.hasOwn(OUTBOX_ROUTES, type), type).toBe(true);
    }
  });

  it('sends new listings to saved-search matching and price changes to price-drop alerts', () => {
    expect(OUTBOX_ROUTES[ListingOutboxEvent.Published]).toEqual([
      SEARCH_INDEXING_QUEUE,
      SAVED_SEARCH_MATCHING_QUEUE,
    ]);
    expect(OUTBOX_ROUTES[ListingOutboxEvent.Updated]).toEqual([
      SEARCH_INDEXING_QUEUE,
      PRICE_DROP_ALERTS_QUEUE,
    ]);
  });

  it('keeps the saved-searches index in step with every saved-search change', () => {
    for (const type of Object.values(SavedSearchOutboxEvent)) {
      expect(OUTBOX_ROUTES[type]).toEqual([SAVED_SEARCH_INDEXING_QUEUE]);
    }
  });

  it('routes chat messages to the chat events queue and sold/removed listings to chat notices', () => {
    expect(OUTBOX_ROUTES[ChatOutboxEvent.MessageCreated]).toEqual([CHAT_EVENTS_QUEUE]);
    expect(OUTBOX_ROUTES[ListingOutboxEvent.Sold]).toContain(CHAT_SYSTEM_MESSAGES_QUEUE);
    expect(OUTBOX_ROUTES[ListingOutboxEvent.Archived]).toContain(CHAT_SYSTEM_MESSAGES_QUEUE);
  });

  it('sends every offer event to the offer events queue (none is marked failed)', () => {
    for (const type of Object.values(OfferOutboxEvent)) {
      expect(OUTBOX_ROUTES[type]).toEqual([OFFER_EVENTS_QUEUE]);
    }
  });

  it('ends the bargaining of sold, removed and expired listings', () => {
    expect(OUTBOX_ROUTES[ListingOutboxEvent.Sold]).toEqual([
      SEARCH_INDEXING_QUEUE,
      CHAT_SYSTEM_MESSAGES_QUEUE,
      OFFER_LISTING_EVENTS_QUEUE,
    ]);
    expect(OUTBOX_ROUTES[ListingOutboxEvent.Archived]).toEqual([
      SEARCH_INDEXING_QUEUE,
      CHAT_SYSTEM_MESSAGES_QUEUE,
      OFFER_LISTING_EVENTS_QUEUE,
    ]);
    expect(OUTBOX_ROUTES[ListingOutboxEvent.Expired]).toEqual([
      SEARCH_INDEXING_QUEUE,
      OFFER_LISTING_EVENTS_QUEUE,
    ]);
    expect(OUTBOX_ROUTES[ListingOutboxEvent.Renewed]).not.toContain(OFFER_LISTING_EVENTS_QUEUE);
  });
});
