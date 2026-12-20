import {
  ACCOUNT_STATUSES,
  DEVICE_PLATFORMS,
  ITEM_CONDITIONS,
  LISTING_STATUSES,
  MEDIA_PURPOSES,
  MEDIA_STATUSES,
  USER_ROLES,
} from '@bholtav/shared-types';
import { pgEnum } from 'drizzle-orm/pg-core';

export const userRoleEnum = pgEnum('user_role', USER_ROLES);
export const accountStatusEnum = pgEnum('account_status', ACCOUNT_STATUSES);
export const devicePlatformEnum = pgEnum('device_platform', DEVICE_PLATFORMS);
export const mediaPurposeEnum = pgEnum('media_purpose', MEDIA_PURPOSES);
export const mediaStatusEnum = pgEnum('media_status', MEDIA_STATUSES);
export const listingStatusEnum = pgEnum('listing_status', LISTING_STATUSES);
export const itemConditionEnum = pgEnum('item_condition', ITEM_CONDITIONS);

/** Why a refresh token was revoked (a rotated token is not revoked: it has `used_at`). */
export const TOKEN_REVOCATION_REASONS = Object.freeze([
  'sign_out',
  'reuse_detected',
  'password_changed',
  'account_suspended',
  'account_deleted',
  'device_removed',
  'admin_revoked',
] as const);
export type TokenRevocationReason = (typeof TOKEN_REVOCATION_REASONS)[number];
export const tokenRevocationReasonEnum = pgEnum(
  'token_revocation_reason',
  TOKEN_REVOCATION_REASONS,
);

/** Who performed an audited action. */
export const AUDIT_ACTOR_TYPES = Object.freeze(['user', 'admin', 'system'] as const);
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];
export const auditActorTypeEnum = pgEnum('audit_actor_type', AUDIT_ACTOR_TYPES);

/** State of an idempotent request: being processed, or finished with a stored response. */
export const IDEMPOTENCY_STATUSES = Object.freeze(['in_progress', 'completed'] as const);
export type IdempotencyStatus = (typeof IDEMPOTENCY_STATUSES)[number];
export const idempotencyStatusEnum = pgEnum('idempotency_status', IDEMPOTENCY_STATUSES);
