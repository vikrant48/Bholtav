import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Db, Tx } from './client.js';
import { type OutboxEvent, outboxEvents } from './schema/outbox-events.js';

/** Longest `last_error` the table accepts (outbox_events_last_error_check). */
const MAX_ERROR_LENGTH = 2000;

export interface OutboxEventInput {
  /** What changed, e.g. `listing`. */
  readonly aggregateType: string;
  readonly aggregateId: string;
  /** Dotted lowercase name, e.g. `listing.published`. */
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}

/**
 * Records an event in the transactional outbox. Call it with the transaction that makes the change
 * the event describes, so both commit or neither does (brief §4: no lost events). The worker's
 * outbox relay publishes it afterwards.
 */
export async function enqueueOutboxEvent(db: Db | Tx, event: OutboxEventInput): Promise<string> {
  const [row] = await db
    .insert(outboxEvents)
    .values({
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      eventType: event.eventType,
      payload: event.payload,
    })
    .returning({ id: outboxEvents.id });
  if (row === undefined) throw new Error('enqueueOutboxEvent: insert returned no row');
  return row.id;
}

/** What a queue consumer receives for an outbox event (the BullMQ job data). */
export interface OutboxEventMessage {
  readonly id: string;
  readonly eventType: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly payload: Record<string, unknown>;
  /** ISO 8601 time the event was recorded. */
  readonly occurredAt: string;
}

/** The job data for an outbox event. */
export function toOutboxEventMessage(event: OutboxEvent): OutboxEventMessage {
  return {
    id: event.id,
    eventType: event.eventType,
    aggregateType: event.aggregateType,
    aggregateId: event.aggregateId,
    payload: event.payload,
    occurredAt: event.createdAt.toISOString(),
  };
}

/*
 * Relay side. Call these inside ONE transaction: claim, publish, then mark. The claimed rows stay
 * locked until it ends, and concurrent relays skip them (FOR UPDATE SKIP LOCKED), so each event is
 * handed to the queues by one relay at a time.
 */

/** Locks and returns up to `limit` pending events that are due, oldest first. */
export function claimPendingOutboxEvents(tx: Tx, limit: number): Promise<OutboxEvent[]> {
  return tx
    .select()
    .from(outboxEvents)
    .where(
      and(
        isNull(outboxEvents.publishedAt),
        isNull(outboxEvents.failedAt),
        lte(outboxEvents.availableAt, sql`now()`),
      ),
    )
    .orderBy(asc(outboxEvents.availableAt), asc(outboxEvents.id))
    .limit(limit)
    .for('update', { skipLocked: true });
}

export async function markOutboxEventsPublished(tx: Tx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(outboxEvents)
    .set({ publishedAt: sql`now()`, lastError: null })
    .where(inArray(outboxEvents.id, [...ids]));
}

/** Records a failed attempt; the event becomes due again after `retryInMs`. */
export async function rescheduleOutboxEvent(
  tx: Tx,
  id: string,
  error: string,
  retryInMs: number,
): Promise<void> {
  await tx
    .update(outboxEvents)
    .set({
      attempts: sql`${outboxEvents.attempts} + 1`,
      lastError: error.slice(0, MAX_ERROR_LENGTH),
      availableAt: sql`now() + make_interval(secs => ${retryInMs / 1000})`,
    })
    .where(eq(outboxEvents.id, id));
}

/** Gives up on an event: it stays in the table, with the reason, for a person to look at. */
export async function markOutboxEventFailed(tx: Tx, id: string, error: string): Promise<void> {
  await tx
    .update(outboxEvents)
    .set({
      attempts: sql`${outboxEvents.attempts} + 1`,
      lastError: error.slice(0, MAX_ERROR_LENGTH),
      failedAt: sql`now()`,
    })
    .where(eq(outboxEvents.id, id));
}
