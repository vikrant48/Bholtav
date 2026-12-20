import { Inject, Injectable } from '@nestjs/common';
import {
  claimPendingOutboxEvents,
  type Database,
  markOutboxEventFailed,
  markOutboxEventsPublished,
  type OutboxEvent,
  rescheduleOutboxEvent,
  type Tx,
} from '@bholtav/db';
import { DATABASE } from '../database/database.module.js';

/** The relay's view of `outbox_events`. Every method runs inside `inTransaction`. */
export interface OutboxBatch {
  readonly events: readonly OutboxEvent[];
  markPublished(ids: readonly string[]): Promise<void>;
  reschedule(id: string, error: string, retryInMs: number): Promise<void>;
  markFailed(id: string, error: string): Promise<void>;
}

@Injectable()
export class OutboxRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /**
   * Claims up to `limit` due events (locked until `work` returns; other relays skip them) and
   * commits whatever `work` records about them. If `work` throws, nothing is recorded and the
   * events become claimable again.
   */
  withClaimedBatch<T>(limit: number, work: (batch: OutboxBatch) => Promise<T>): Promise<T> {
    return this.database.primary.transaction(async (tx: Tx) => {
      const events = await claimPendingOutboxEvents(tx, limit);
      return work({
        events,
        markPublished: (ids) => markOutboxEventsPublished(tx, ids),
        reschedule: (id, error, retryInMs) => rescheduleOutboxEvent(tx, id, error, retryInMs),
        markFailed: (id, error) => markOutboxEventFailed(tx, id, error),
      });
    });
  }
}
