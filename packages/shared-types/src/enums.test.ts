import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  ACCOUNT_STATUSES,
  APP_DEVICE_PLATFORMS,
  AccountStatus,
  DEAL_METHODS,
  DEVICE_PLATFORMS,
  DevicePlatform,
  DealMethod,
  ITEM_CONDITIONS,
  ItemCondition,
  LISTING_STATUSES,
  ListingStatus,
  MEDIA_PURPOSES,
  MEDIA_STATUSES,
  MediaPurpose,
  MediaStatus,
  MESSAGE_TYPES,
  MessageType,
  OFFER_STATUSES,
  ORDER_STATUSES,
  OfferStatus,
  OrderStatus,
  USER_ROLES,
  UserRole,
} from './index.js';

const enums = [
  ['UserRole', UserRole, USER_ROLES],
  ['ListingStatus', ListingStatus, LISTING_STATUSES],
  ['ItemCondition', ItemCondition, ITEM_CONDITIONS],
  ['OfferStatus', OfferStatus, OFFER_STATUSES],
  ['DealMethod', DealMethod, DEAL_METHODS],
  ['OrderStatus', OrderStatus, ORDER_STATUSES],
  ['AccountStatus', AccountStatus, ACCOUNT_STATUSES],
  ['DevicePlatform', DevicePlatform, DEVICE_PLATFORMS],
  ['MediaPurpose', MediaPurpose, MEDIA_PURPOSES],
  ['MediaStatus', MediaStatus, MEDIA_STATUSES],
  ['MessageType', MessageType, MESSAGE_TYPES],
] as const;

describe.each(enums)('%s', (_name, enumObject, values) => {
  it('lists exactly the values of the enum object, in declaration order', () => {
    expect([...values]).toEqual(Object.values(enumObject));
  });

  it('has unique values', () => {
    expect(new Set(values).size).toBe(values.length);
  });

  it('is frozen at runtime, object and tuple', () => {
    expect(Object.isFrozen(enumObject)).toBe(true);
    expect(Object.isFrozen(values)).toBe(true);
  });

  it('uses lowercase snake_case values (stored in the database and sent over the API)', () => {
    for (const value of values) {
      expect(value).toMatch(/^[a-z]+(_[a-z]+)*$/);
    }
  });
});

describe('types', () => {
  it('keeps literal types after freezing', () => {
    expectTypeOf(UserRole.Admin).toEqualTypeOf<'admin'>();
    expectTypeOf(USER_ROLES).toEqualTypeOf<readonly ['user', 'moderator', 'admin']>();
    expectTypeOf<UserRole>().toEqualTypeOf<'user' | 'moderator' | 'admin'>();
  });
});

describe('domain values', () => {
  it('matches the bargaining and order flows in the brief', () => {
    expect(ListingStatus.Reserved).toBe('reserved');
    expect(OfferStatus.AwaitingSeller).toBe('awaiting_seller');
    expect(OrderStatus.Paid).toBe('paid');
    expect(DealMethod.SecurePay).toBe('secure_pay');
  });

  it('keeps the admin panel platform out of the app sign-in platforms', () => {
    expect([...APP_DEVICE_PLATFORMS]).toEqual(DEVICE_PLATFORMS.filter((p) => p !== 'admin'));
    expect(AccountStatus.Banned).toBe('banned');
  });

  it('has the chat message types and the private chat photo purpose', () => {
    expect([...MESSAGE_TYPES]).toEqual(['text', 'image', 'offer', 'system']);
    expect(MediaPurpose.ChatImage).toBe('chat_image');
  });
});
