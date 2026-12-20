import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { timestamptz } from './columns.js';
import { idempotencyStatusEnum } from './enums.js';
import { users } from './users.js';

/**
 * Idempotency keys for create-offer, create-order and payment endpoints (brief §4). The first
 * request with a key stores `in_progress` (with a lease in `locked_until`), then the response; a
 * retry with the same key and the same request gets the stored response, a retry with a different
 * request is rejected.
 */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The operation, e.g. `offers.create`. Keys are unique per user and scope. */
    scope: text('scope').notNull(),
    /** The client's `Idempotency-Key` header. */
    key: text('key').notNull(),
    /** Lowercase hex SHA-256 of the normalised request (method, path, body). */
    requestHash: text('request_hash').notNull(),
    status: idempotencyStatusEnum('status').notNull().default('in_progress'),
    responseStatus: integer('response_status'),
    responseBody: jsonb('response_body'),
    /** While `in_progress`: after this time another request may take the key over. */
    lockedUntil: timestamptz('locked_until'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'idempotency_keys_pkey', columns: [t.userId, t.scope, t.key] }),
    index('idempotency_keys_expires_at_idx').on(t.expiresAt),
    check('idempotency_keys_key_check', sql`char_length(${t.key}) BETWEEN 1 AND 255`),
    check('idempotency_keys_scope_check', sql`${t.scope} ~ '^[a-z0-9_]+(\\.[a-z0-9_]+)+$'`),
    check('idempotency_keys_request_hash_check', sql`${t.requestHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'idempotency_keys_state_check',
      sql`CASE ${t.status}
        WHEN 'in_progress' THEN ${t.lockedUntil} IS NOT NULL AND ${t.responseStatus} IS NULL
        ELSE ${t.responseStatus} BETWEEN 100 AND 599 AND ${t.lockedUntil} IS NULL
      END`,
    ),
    check('idempotency_keys_expiry_check', sql`${t.expiresAt} > ${t.createdAt}`),
  ],
);

export type IdempotencyKey = typeof idempotencyKeys.$inferSelect;
export type NewIdempotencyKey = typeof idempotencyKeys.$inferInsert;
