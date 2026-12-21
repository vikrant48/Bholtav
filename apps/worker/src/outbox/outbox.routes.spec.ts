import { ListingOutboxEvent, MediaOutboxEvent, SavedSearchOutboxEvent } from '@bholtav/db';
import { PRICE_DROP_ALERTS_QUEUE, SAVED_SEARCH_MATCHING_QUEUE } from '../alerts/alert-queues.js';
import { SAVED_SEARCH_INDEXING_QUEUE } from '../search/saved-search-indexing.processor.js';
import { SEARCH_INDEXING_QUEUE } from '../search/search.processor.js';
import { OUTBOX_ROUTES } from './outbox.routes.js';

describe('OUTBOX_ROUTES', () => {
  it('has a route for every event type the features produce', () => {
    const types = [
      ...Object.values(MediaOutboxEvent),
      ...Object.values(ListingOutboxEvent),
      ...Object.values(SavedSearchOutboxEvent),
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
});
