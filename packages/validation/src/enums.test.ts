import {
  ACCOUNT_STATUSES,
  APP_DEVICE_PLATFORMS,
  DEAL_METHODS,
  ITEM_CONDITIONS,
  LISTING_STATUSES,
  OFFER_STATUSES,
  ORDER_STATUSES,
  USER_ROLES,
} from '@bholtav/shared-types';
import { describe, expect, it } from 'vitest';
import {
  accountStatusSchema,
  dealMethodSchema,
  devicePlatformSchema,
  itemConditionSchema,
  listingStatusSchema,
  offerStatusSchema,
  orderStatusSchema,
  userRoleSchema,
} from './enums.js';
import { ValidationMessage } from './messages.js';

const cases = [
  ['UserRole', userRoleSchema, USER_ROLES],
  ['ListingStatus', listingStatusSchema, LISTING_STATUSES],
  ['ItemCondition', itemConditionSchema, ITEM_CONDITIONS],
  ['OfferStatus', offerStatusSchema, OFFER_STATUSES],
  ['DealMethod', dealMethodSchema, DEAL_METHODS],
  ['OrderStatus', orderStatusSchema, ORDER_STATUSES],
  ['AccountStatus', accountStatusSchema, ACCOUNT_STATUSES],
  ['DevicePlatform', devicePlatformSchema, APP_DEVICE_PLATFORMS],
] as const;

describe.each(cases)('%s schema', (id, schema, values) => {
  it('accepts every value from shared-types', () => {
    for (const value of values) {
      expect(schema.parse(value)).toBe(value);
    }
    expect(schema.options).toEqual(values);
  });

  it.each([['unknown'], [''], ['ACTIVE'], [' user'], [1], [null], [undefined]])(
    'rejects %j with EnumInvalid',
    (value) => {
      expect(schema.safeParse(value).error?.issues.map((issue) => issue.message)).toEqual([
        ValidationMessage.EnumInvalid,
      ]);
    },
  );

  it('converts to OpenAPI 3.0 as a named component', () => {
    expect(schema['~standard'].jsonSchema.output({ target: 'openapi-3.0' })).toEqual({
      $ref: `#/definitions/${id}`,
      definitions: { [id]: { type: 'string', enum: [...values] } },
    });
  });
});
