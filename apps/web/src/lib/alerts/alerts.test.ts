import type { Notification } from '@bholtav/api-client';
import { createTranslator } from '@bholtav/i18n';
import { describe, expect, it } from 'vitest';
import { webCatalogs } from '@/lib/i18n/catalogs';
import { alertHref, alertText, badgeText } from './alerts';

const t = createTranslator('en', webCatalogs);
const LISTING_ID = '0193b3a0-7c1e-7d2a-9f00-00000000d001';

function newMatches(count: number): Notification {
  return {
    id: '0193b3a0-7c1e-7d2a-9f00-00000000f001',
    readAt: null,
    createdAt: '2026-12-21T10:00:00.000Z',
    type: 'saved_search.new_matches',
    data: {
      savedSearchId: '0193b3a0-7c1e-7d2a-9f00-00000000f101',
      savedSearchName: 'Phones near me',
      count,
      listingIds: [LISTING_ID],
      firstListingTitle: 'iPhone 13',
    },
  };
}

const priceDrop: Extract<Notification, { type: 'favorite.price_drop' }> = {
  id: '0193b3a0-7c1e-7d2a-9f00-00000000f002',
  readAt: null,
  createdAt: '2026-12-21T10:00:00.000Z',
  type: 'favorite.price_drop',
  data: {
    listingId: LISTING_ID,
    listingTitle: 'iPhone 13',
    previousPricePaise: 3_500_000,
    pricePaise: 3_200_000,
  },
};

describe('alertText', () => {
  it('names the saved search and the count (or the single item)', () => {
    expect(alertText(newMatches(3), t, 'en')).toBe('3 new items for “Phones near me”');
    expect(alertText(newMatches(1), t, 'en')).toBe('New item for “Phones near me”: iPhone 13');
  });

  it('shows the new and the previous price of a price drop', () => {
    expect(alertText(priceDrop, t, 'en')).toBe('iPhone 13 is now ₹32,000 (was ₹35,000)');
  });
});

const CONVERSATION_ID = '0193b3a0-7c1e-7d2a-9f00-00000000c001';

const offerReceived: Notification = {
  id: '0193b3a0-7c1e-7d2a-9f00-00000000f003',
  readAt: null,
  createdAt: '2026-12-21T10:00:00.000Z',
  type: 'offer.received',
  data: {
    negotiationId: '0193b3a0-7c1e-7d2a-9f00-00000000f301',
    conversationId: CONVERSATION_ID,
    listingId: LISTING_ID,
    listingTitle: 'iPhone 13',
    role: 'seller',
    minPaise: 2_800_000,
    maxPaise: 3_000_000,
  },
};

describe('offer alerts', () => {
  it('shows the buyer range to the seller and opens the chat', () => {
    expect(alertText(offerReceived, t, 'en')).toBe('New offer on iPhone 13: ₹28,000 – ₹30,000');
    expect(alertHref(offerReceived)).toBe(`/chats/${CONVERSATION_ID}`);
  });
});

describe('alertHref', () => {
  it('opens the product page of a price drop', () => {
    expect(alertHref(priceDrop)).toBe(`/item/iphone-13-${LISTING_ID}`);
  });
});

describe('badgeText', () => {
  it('caps the number at 99+', () => {
    expect(badgeText(7)).toBe('7');
    expect(badgeText(99)).toBe('99');
    expect(badgeText(250)).toBe('99+');
  });
});
