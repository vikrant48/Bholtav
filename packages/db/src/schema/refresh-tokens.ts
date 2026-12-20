import { sql } from 'drizzle-orm';
import { type AnyPgColumn, check, index, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { timestamptz, uuidV7PrimaryKey } from './columns.js';
import { tokenRevocationReasonEnum } from './enums.js';
import { devices } from './devices.js';
import { users } from './users.js';

/**
 * Rotating refresh tokens (brief §5): only a SHA-256 hash of each token is stored. Every refresh
 * uses the token (`used_at`) and issues a new one in the same family (`replaced_by_id`). Presenting
 * a token that was already used means it was stolen: the whole family is revoked.
 */
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuidV7PrimaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    /** All tokens issued from one sign-in share a family. */
    familyId: uuid('family_id').notNull(),
    /** Lowercase hex SHA-256 of the token. The token itself is never stored. */
    tokenHash: text('token_hash').notNull().unique('refresh_tokens_token_hash_key'),
    replacedById: uuid('replaced_by_id').references((): AnyPgColumn => refreshTokens.id, {
      onDelete: 'set null',
    }),
    expiresAt: timestamptz('expires_at').notNull(),
    usedAt: timestamptz('used_at'),
    revokedAt: timestamptz('revoked_at'),
    revokedReason: tokenRevocationReasonEnum('revoked_reason'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('refresh_tokens_family_id_idx').on(t.familyId),
    index('refresh_tokens_user_id_idx').on(t.userId),
    index('refresh_tokens_device_id_idx').on(t.deviceId),
    index('refresh_tokens_expires_at_idx').on(t.expiresAt),
    check('refresh_tokens_token_hash_check', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check('refresh_tokens_expiry_check', sql`${t.expiresAt} > ${t.createdAt}`),
    check(
      'refresh_tokens_revoked_check',
      sql`(${t.revokedAt} IS NULL) = (${t.revokedReason} IS NULL)`,
    ),
    check(
      'refresh_tokens_replaced_check',
      sql`${t.replacedById} IS NULL OR ${t.usedAt} IS NOT NULL`,
    ),
  ],
);

export type RefreshToken = typeof refreshTokens.$inferSelect;
export type NewRefreshToken = typeof refreshTokens.$inferInsert;
