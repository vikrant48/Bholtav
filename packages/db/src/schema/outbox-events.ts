import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text } from 'drizzle-orm/pg-core';
import { timestamptz, uuidV7PrimaryKey } from './columns.js';

/**
 * Transactional outbox (brief §4): a service writes its event in the same transaction as the
 * change it describes; the worker's outbox relay later publishes it to BullMQ queues. An event is
 * pending until `published_at` is set, or `failed_at` if it can never be published.
 */
export const outboxEvents = pgTable(
  'outbox_events',
  {
    /** UUID v7: roughly ordered by creation time, which is the publishing order. */
    id: uuidV7PrimaryKey(),
    /** What changed, e.g. `listing` / its ID. */
    aggregateType: text('aggregate_type').notNull(),
    aggregateId: text('aggregate_id').notNull(),
    /** Dotted lowercase name, e.g. `listing.published`. */
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    /** Not published before this time (used for retry back-off). */
    availableAt: timestamptz('available_at').notNull().defaultNow(),
    publishedAt: timestamptz('published_at'),
    failedAt: timestamptz('failed_at'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
  },
  (t) => [
    // The relay's work queue: pending events in publishing order.
    index('outbox_events_pending_idx')
      .on(t.availableAt, t.id)
      .where(sql`${t.publishedAt} IS NULL AND ${t.failedAt} IS NULL`),
    index('outbox_events_failed_idx')
      .on(t.failedAt)
      .where(sql`${t.failedAt} IS NOT NULL`),
    check('outbox_events_event_type_check', sql`${t.eventType} ~ '^[a-z0-9_]+(\\.[a-z0-9_]+)+$'`),
    check(
      'outbox_events_aggregate_check',
      sql`char_length(${t.aggregateType}) BETWEEN 1 AND 64 AND char_length(${t.aggregateId}) BETWEEN 1 AND 128`,
    ),
    check('outbox_events_payload_check', sql`jsonb_typeof(${t.payload}) = 'object'`),
    check('outbox_events_attempts_check', sql`${t.attempts} >= 0`),
    check('outbox_events_state_check', sql`${t.publishedAt} IS NULL OR ${t.failedAt} IS NULL`),
    check('outbox_events_last_error_check', sql`char_length(${t.lastError}) <= 2000`),
  ],
);

export type OutboxEvent = typeof outboxEvents.$inferSelect;
export type NewOutboxEvent = typeof outboxEvents.$inferInsert;
