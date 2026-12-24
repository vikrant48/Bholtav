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
import { z } from 'zod';
import { ValidationMessage } from './messages.js';

// Built from the shared-types tuples so a new enum value is accepted everywhere at once. The meta
// ids name the reusable OpenAPI components.

/** A user's role (`user`, `moderator`, `admin`). */
export const userRoleSchema = z
  .enum(USER_ROLES, { error: ValidationMessage.EnumInvalid })
  .meta({ id: 'UserRole' });

/** A listing's lifecycle status. */
export const listingStatusSchema = z
  .enum(LISTING_STATUSES, { error: ValidationMessage.EnumInvalid })
  .meta({ id: 'ListingStatus' });

/** The condition a seller declares for an item. */
export const itemConditionSchema = z
  .enum(ITEM_CONDITIONS, { error: ValidationMessage.EnumInvalid })
  .meta({ id: 'ItemCondition' });

/** The state of a negotiation. */
export const offerStatusSchema = z
  .enum(OFFER_STATUSES, { error: ValidationMessage.EnumInvalid })
  .meta({ id: 'OfferStatus' });

/** How buyer and seller complete a deal. */
export const dealMethodSchema = z
  .enum(DEAL_METHODS, { error: ValidationMessage.EnumInvalid })
  .meta({ id: 'DealMethod' });

/** An order's lifecycle status. */
export const orderStatusSchema = z
  .enum(ORDER_STATUSES, { error: ValidationMessage.EnumInvalid })
  .meta({ id: 'OrderStatus' });

/** State of an account (active, suspended, deleted, banned). */
export const accountStatusSchema = z
  .enum(ACCOUNT_STATUSES, { error: ValidationMessage.EnumInvalid })
  .meta({ id: 'AccountStatus' });

/**
 * Platform of a device signing in through the app endpoints. The admin panel platform (`admin`) is
 * not accepted here: admin sessions are created only by the admin sign-in (Step 20).
 */
export const devicePlatformSchema = z
  .enum(APP_DEVICE_PLATFORMS, { error: ValidationMessage.EnumInvalid })
  .meta({ id: 'DevicePlatform' });
