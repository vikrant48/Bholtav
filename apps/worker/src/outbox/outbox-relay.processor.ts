import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { QueueService } from '../queue/queue.service.js';
import { OutboxRelayService } from './outbox-relay.service.js';

/** Queue whose scheduled jobs run the outbox relay. */
export const OUTBOX_RELAY_QUEUE = 'outbox-relay';

/**
 * Runs the outbox relay as a BullMQ job every `OUTBOX_POLL_INTERVAL_MS`. The job scheduler makes
 * one job per tick across all worker processes; a tick that overlaps a slow one is still safe,
 * because concurrent relays skip each other's claimed events.
 */
@Injectable()
export class OutboxRelayProcessor implements OnApplicationBootstrap {
  private readonly logger = new Logger('OutboxRelay');

  constructor(
    private readonly relay: OutboxRelayService,
    private readonly queues: QueueService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.queues.createWorker(
      OUTBOX_RELAY_QUEUE,
      async () => {
        const result = await this.relay.drain();
        if (result.claimed > 0) {
          this.logger.log(
            `Published ${String(result.published)}, retrying ${String(result.retried)}, failed ${String(result.failed)}`,
          );
        }
        return result;
      },
      { concurrency: 1 },
    );
    await this.queues
      .queue(OUTBOX_RELAY_QUEUE)
      .upsertJobScheduler(
        'outbox-relay',
        { every: this.env.OUTBOX_POLL_INTERVAL_MS },
        { name: 'relay', opts: { removeOnComplete: true, removeOnFail: 100 } },
      );
  }
}
