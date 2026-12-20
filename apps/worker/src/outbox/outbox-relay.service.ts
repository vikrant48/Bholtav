import { Inject, Injectable, Logger } from '@nestjs/common';
import { type OutboxEvent, toOutboxEventMessage } from '@bholtav/db';
import { ENV, type Env } from '../config/env.js';
import { QueueService } from '../queue/queue.service.js';
import { OutboxRepository } from './outbox.repository.js';
import { type OutboxRoutes, OUTBOX_ROUTES_TOKEN } from './outbox.routes.js';

export interface RelayResult {
  /** Events claimed in this batch. */
  claimed: number;
  published: number;
  /** Hand-off to Redis failed; the event is retried later. */
  retried: number;
  /** Given up: no route, or too many failed attempts. */
  failed: number;
}

/** Longest wait between two attempts of the same event. */
const MAX_RETRY_DELAY_MS = 5 * 60_000;

/**
 * Longest wait for Redis to accept one event's jobs. The claimed rows stay locked meanwhile, so
 * an unreachable Redis must fail fast (the event is retried) instead of holding the transaction.
 */
export const PUBLISH_TIMEOUT_MS = 5_000;

/** Exponential back-off: 2 s, 4 s, 8 s, ... capped at 5 minutes. */
export function retryDelayMs(attempt: number): number {
  return Math.min(1_000 * 2 ** attempt, MAX_RETRY_DELAY_MS);
}

/**
 * Publishes outbox events to BullMQ queues (brief §4: transactional outbox, no lost events).
 *
 * Delivery is at-least-once: each queue gets one job per event with `jobId` = the event's ID,
 * so BullMQ ignores a second add of the same event while the first job is still kept. A crash
 * between the hand-off and the commit can still deliver an event twice after that window, so
 * consumers must be idempotent (key their work on `job.data.id`).
 */
@Injectable()
export class OutboxRelayService {
  private readonly logger = new Logger('OutboxRelay');

  constructor(
    private readonly repository: OutboxRepository,
    private readonly queues: QueueService,
    @Inject(OUTBOX_ROUTES_TOKEN) private readonly routes: OutboxRoutes,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Publishes one batch of due events. */
  relayBatch(): Promise<RelayResult> {
    return this.repository.withClaimedBatch(this.env.OUTBOX_BATCH_SIZE, async (batch) => {
      const result: RelayResult = {
        claimed: batch.events.length,
        published: 0,
        retried: 0,
        failed: 0,
      };
      const published: string[] = [];
      for (const event of batch.events) {
        if (!Object.hasOwn(this.routes, event.eventType)) {
          const reason = `No route for event type "${event.eventType}"`;
          this.logger.error(`${reason} (event ${event.id}); marked failed`);
          await batch.markFailed(event.id, reason);
          result.failed += 1;
          continue;
        }
        const queueNames = this.routes[event.eventType] ?? [];
        if (queueNames.length === 0) {
          // A known event no feature consumes yet (e.g. until search indexing exists).
          published.push(event.id);
          continue;
        }
        try {
          await this.publish(event, queueNames);
          published.push(event.id);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          const attempt = event.attempts + 1;
          if (attempt >= this.env.OUTBOX_MAX_ATTEMPTS) {
            this.logger.error(
              `Event ${event.id} failed ${String(attempt)} times; marked failed: ${reason}`,
            );
            await batch.markFailed(event.id, reason);
            result.failed += 1;
          } else {
            this.logger.warn(
              `Event ${event.id} not published (attempt ${String(attempt)}): ${reason}`,
            );
            await batch.reschedule(event.id, reason, retryDelayMs(attempt));
            result.retried += 1;
          }
        }
      }
      await batch.markPublished(published);
      result.published = published.length;
      return result;
    });
  }

  /**
   * Relays batches until the backlog is drained or `maxBatches` were sent (so one job run stays
   * short; the next run continues).
   */
  async drain(maxBatches = 10): Promise<RelayResult> {
    const total: RelayResult = { claimed: 0, published: 0, retried: 0, failed: 0 };
    for (let i = 0; i < maxBatches; i += 1) {
      const result = await this.relayBatch();
      total.claimed += result.claimed;
      total.published += result.published;
      total.retried += result.retried;
      total.failed += result.failed;
      if (result.claimed < this.env.OUTBOX_BATCH_SIZE) break;
    }
    return total;
  }

  private async publish(event: OutboxEvent, queueNames: readonly string[]): Promise<void> {
    const message = toOutboxEventMessage(event);
    const adds = Promise.all(
      queueNames.map((name) =>
        this.queues.queue(name).add(event.eventType, message, { jobId: event.id }),
      ),
    );
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Redis did not accept the jobs within ${String(PUBLISH_TIMEOUT_MS)} ms`));
      }, PUBLISH_TIMEOUT_MS);
    });
    try {
      await Promise.race([adds, timeout]);
    } finally {
      clearTimeout(timer);
      // A late failure of an abandoned add must not become an unhandled rejection.
      adds.catch(() => undefined);
    }
  }
}
