import { newMatchesData, priceDropData, priceDropOf } from './alert-data.js';

const SEARCH = { id: '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f70', name: 'Phones in Pune' };

function listingId(n: number): string {
  return `0193f5a2-7c1e-7d40-9a51-${n.toString(16).padStart(12, '0')}`;
}

describe('newMatchesData', () => {
  it('counts every match and keeps the five newest, newest first', () => {
    const matches = Array.from({ length: 7 }, (_, i) => ({
      listingId: listingId(i + 1),
      title: `Phone ${String(i + 1)}`,
      matchedAt: new Date(Date.UTC(2026, 11, 21, 10, i)),
    }));

    expect(newMatchesData(SEARCH, matches)).toEqual({
      savedSearchId: SEARCH.id,
      savedSearchName: 'Phones in Pune',
      count: 7,
      listingIds: [7, 6, 5, 4, 3].map(listingId),
      firstListingTitle: 'Phone 7',
    });
  });

  it('orders matches of the same time by listing ID (newest first)', () => {
    const at = new Date('2026-12-21T10:00:00Z');
    const data = newMatchesData(SEARCH, [
      { listingId: listingId(1), title: 'A', matchedAt: at },
      { listingId: listingId(2), title: 'B', matchedAt: at },
    ]);
    expect(data?.listingIds).toEqual([listingId(2), listingId(1)]);
    expect(data?.firstListingTitle).toBe('B');
  });

  it('returns null without matches', () => {
    expect(newMatchesData(SEARCH, [])).toBeNull();
  });
});

describe('priceDropOf', () => {
  it('reads a price that went down', () => {
    expect(priceDropOf({ previousPricePaise: 500_000, pricePaise: 450_000 })).toEqual({
      previousPricePaise: 500_000,
      pricePaise: 450_000,
    });
  });

  it('ignores raises, unchanged prices and events without prices', () => {
    expect(priceDropOf({ previousPricePaise: 450_000, pricePaise: 500_000 })).toBeNull();
    expect(priceDropOf({ previousPricePaise: 500_000, pricePaise: 500_000 })).toBeNull();
    expect(priceDropOf({ previousPricePaise: null, pricePaise: 500_000 })).toBeNull();
    expect(priceDropOf({ previousPricePaise: '500000', pricePaise: 400_000 })).toBeNull();
    expect(priceDropOf({ fields: ['title'] })).toBeNull();
  });
});

describe('priceDropData', () => {
  it('builds the alert data and refuses invalid prices', () => {
    const input = {
      listingId: listingId(1),
      listingTitle: 'Teak sofa',
      previousPricePaise: 1_500_000,
      pricePaise: 1_200_000,
    };
    expect(priceDropData(input)).toEqual(input);
    expect(() => priceDropData({ ...input, pricePaise: 0 })).toThrow();
  });
});
