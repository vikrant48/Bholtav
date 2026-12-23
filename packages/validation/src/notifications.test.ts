import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  isExpoPushToken,
  isWithinQuietHours,
  markNotificationsReadSchema,
  MAX_MARK_READ_IDS,
  notificationCategoryOf,
  notificationPath,
  notificationSchema,
  notificationsPageSchema,
  pushChannelOf,
  pushDataSchema,
  updateNotificationSettingsSchema,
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

const offerReceived = {
  id: ID,
  type: 'offer.received',
  data: {
    negotiationId: ID,
    conversationId: ID,
    listingId: LISTING,
    listingTitle: 'iPhone 13',
    role: 'seller',
    minPaise: 3_000_000,
    maxPaise: 3_500_000,
  },
  readAt: null,
  createdAt: '2026-12-23T10:00:00.000Z',
} as const;

describe('Step 16 notification types', () => {
  it('parses offer and order notifications', () => {
    expect(notificationSchema.parse(offerReceived)).toEqual(offerReceived);
    const order = {
      ...offerReceived,
      type: 'order.updated',
      data: {
        orderId: ID,
        listingId: LISTING,
        listingTitle: 'iPhone 13',
        status: 'paid',
        event: 'paid',
        role: 'seller',
      },
    };
    expect(notificationSchema.parse(order)).toEqual(order);
    expect(notificationPath(notificationSchema.parse(order))).toBe(`/orders/${ID}`);
    expect(
      notificationSchema.safeParse({ ...order, data: { ...order.data, status: 'shipped' } })
        .success,
    ).toBe(false);
    expect(notificationSchema.safeParse({ ...offerReceived, data: order.data }).success).toBe(
      false,
    );
  });

  it('maps types to categories, channels and in-app paths', () => {
    expect(notificationCategoryOf('chat.message')).toBe('messages');
    expect(notificationCategoryOf('offer.reservation_ended')).toBe('offers');
    expect(notificationCategoryOf('favorite.price_drop')).toBe('price_drops');
    expect(pushChannelOf('saved_searches')).toBe('alerts');
    expect(notificationPath(offerReceived)).toBe(`/chats/${ID}`);
    expect(notificationPath(priceDrop)).toBe(`/item/teak-table-${LISTING}`);
    expect(notificationPath(notificationSchema.parse(newMatches))).toBe('/saved-searches');
  });
});

describe('isWithinQuietHours', () => {
  const on = { ...DEFAULT_NOTIFICATION_SETTINGS.quietHours, enabled: true };

  it('handles a window crossing midnight in the user time zone', () => {
    // 17:00 UTC = 22:30 in India (inside 22:00–08:00); 03:00 UTC = 08:30 (outside).
    expect(isWithinQuietHours(new Date('2026-12-23T17:00:00Z'), on)).toBe(true);
    expect(isWithinQuietHours(new Date('2026-12-23T20:00:00Z'), on)).toBe(true);
    expect(isWithinQuietHours(new Date('2026-12-23T03:00:00Z'), on)).toBe(false);
    expect(
      isWithinQuietHours(new Date('2026-12-23T17:00:00Z'), { ...on, timezone: 'Europe/London' }),
    ).toBe(false);
  });

  it('is never quiet when off, and handles a same-day window', () => {
    expect(isWithinQuietHours(new Date('2026-12-23T17:00:00Z'), { ...on, enabled: false })).toBe(
      false,
    );
    const afternoon = { ...on, startMinute: 13 * 60, endMinute: 15 * 60, timezone: 'UTC' };
    expect(isWithinQuietHours(new Date('2026-12-23T14:59:00Z'), afternoon)).toBe(true);
    expect(isWithinQuietHours(new Date('2026-12-23T15:00:00Z'), afternoon)).toBe(false);
  });
});

describe('push tokens, payloads and settings input', () => {
  it('accepts Expo push tokens only', () => {
    expect(isExpoPushToken('ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]')).toBe(true);
    expect(isExpoPushToken('ExpoPushToken[abc]')).toBe(true);
    expect(isExpoPushToken('fcm-token')).toBe(false);
    expect(isExpoPushToken(`ExponentPushToken[${'a'.repeat(300)}]`)).toBe(false);
  });

  it('only allows in-app paths in push data', () => {
    expect(pushDataSchema.safeParse({ type: 'chat.message', url: `/chats/${ID}` }).success).toBe(
      true,
    );
    for (const url of ['//evil.example', 'https://evil.example', '/\\evil', 'chats']) {
      expect(pushDataSchema.safeParse({ type: 'chat.message', url }).success, url).toBe(false);
    }
  });

  it('validates a partial settings update', () => {
    expect(updateNotificationSettingsSchema.parse({ push: { offers: false } })).toEqual({
      push: { offers: false },
    });
    const quietHours = {
      enabled: true,
      startMinute: 1320,
      endMinute: 480,
      timezone: 'Asia/Kolkata',
    };
    expect(updateNotificationSettingsSchema.safeParse({ quietHours }).success).toBe(true);
    for (const bad of [
      { quietHours: { ...quietHours, endMinute: 1320 } },
      { quietHours: { ...quietHours, startMinute: 1440 } },
      { quietHours: { ...quietHours, timezone: 'Mars/Base' } },
      { push: { unknown: true } },
    ]) {
      expect(updateNotificationSettingsSchema.safeParse(bad).success).toBe(false);
    }
  });
});
