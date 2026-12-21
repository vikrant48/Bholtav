import { describe, expect, it } from 'vitest';
import {
  markNotificationsReadSchema,
  MAX_MARK_READ_IDS,
  notificationSchema,
  notificationsPageSchema,
} from './notifications.js';

const ID = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f70';
const LISTING = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f71';

const newMatches = {
  id: ID,
  type: 'saved_search.new_matches',
  data: {
    savedSearchId: ID,
    savedSearchName: 'Phones in Pune',
    count: 3,
    listingIds: [LISTING],
    firstListingTitle: 'iPhone 13',
  },
  readAt: null,
  createdAt: '2026-12-20T10:00:00.000Z',
} as const;

const priceDrop = {
  id: ID,
  type: 'favorite.price_drop',
  data: {
    listingId: LISTING,
    listingTitle: 'Teak table',
    previousPricePaise: 2_000_000,
    pricePaise: 1_500_000,
  },
  readAt: '2026-12-20T11:00:00.000Z',
  createdAt: '2026-12-20T10:00:00.000Z',
} as const;

describe('notificationSchema', () => {
  it('parses each type with its data', () => {
    expect(notificationSchema.parse(newMatches)).toEqual(newMatches);
    expect(notificationSchema.parse(priceDrop)).toEqual(priceDrop);
  });

  it('refuses data of another type, unknown types and too many listing IDs', () => {
    expect(notificationSchema.safeParse({ ...newMatches, data: priceDrop.data }).success).toBe(
      false,
    );
    expect(notificationSchema.safeParse({ ...newMatches, type: 'chat.message' }).success).toBe(
      false,
    );
    expect(
      notificationSchema.safeParse({
        ...newMatches,
        data: { ...newMatches.data, listingIds: Array.from({ length: 6 }, () => LISTING) },
      }).success,
    ).toBe(false);
  });
});

describe('notificationsPageSchema', () => {
  it('carries the unread count', () => {
    const page = { items: [newMatches, priceDrop], nextCursor: null, unreadCount: 1 };
    expect(notificationsPageSchema.parse(page)).toEqual(page);
  });
});

describe('markNotificationsReadSchema', () => {
  it('takes either ids or all', () => {
    expect(markNotificationsReadSchema.parse({ ids: [ID] })).toEqual({ ids: [ID] });
    expect(markNotificationsReadSchema.parse({ all: true })).toEqual({ all: true });
  });

  it('refuses both, neither, all: false and too many ids', () => {
    expect(markNotificationsReadSchema.safeParse({}).success).toBe(false);
    expect(markNotificationsReadSchema.safeParse({ ids: [ID], all: true }).success).toBe(false);
    expect(markNotificationsReadSchema.safeParse({ all: false }).success).toBe(false);
    expect(markNotificationsReadSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(
      markNotificationsReadSchema.safeParse({
        ids: Array.from({ length: MAX_MARK_READ_IDS + 1 }, () => ID),
      }).success,
    ).toBe(false);
  });
});
