import { Injectable, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import {
  type OrderEventPayload,
  type PayoutAccountEventPayload,
  OrderOutboxEvent,
  type OrderOutboxEventType,
  type OutboxEventMessage,
} from '@bholtav/db';
import type { Job } from 'bullmq';
import { OrderPushService } from '../notifications/order-push.service.js';
import { PayoutNoticesService } from '../notifications/payout-notices.service.js';
import { QueueService } from '../queue/queue.service.js';
import { ORDER_EVENTS_QUEUE, ORDER_TIMERS_JOB, ORDERS_MAINTENANCE_QUEUE } from './order-queues.js';
import { OrderTimersService } from './order-timers.service.js';

const RETRIES = { attempts: 8, backoff: { type: 'exponential', delay: 5_000 } } as const;
const REPEATING_JOB_OPTIONS = { attempts: 1, removeOnComplete: 30, removeOnFail: 100 } as const;
/** Order deadlines are hours or days: a run every minute is precise enough. */
const TIMERS_EVERY_MS = 60_000;

const ORDER_EVENT_TYPES: readonly string[] = Object.values(OrderOutboxEvent).filter(
  (type) => type !== OrderOutboxEvent.PayoutAccountUpdated,
);

/** Whether a job is an `order.*` outbox event. */
export function isOrderEventJob(job: Pick<Job<OutboxEventMessage>, 'name' | 'data'>): boolean {
  return ORDER_EVENT_TYPES.includes(job.name) && job.data.aggregateType === 'order';
}

/** Whether a job is a `payout_account.updated` outbox event (Step 20: the seller's notice). */
export function isPayoutAccountEventJob(
  job: Pick<Job<OutboxEventMessage>, 'name' | 'data'>,
): boolean {
  return (
    job.name === OrderOutboxEvent.PayoutAccountUpdated &&
    job.data.aggregateType === 'payout_account'
  );
}

/**
 * The jobs of orders (Step 17): the deadline timers and the order events (notifications); from
 * Step 20 also the payout account notices.
 */
@Injectable()
export class OrdersProcessor implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly queues: QueueService,
    private readonly timers: OrderTimersService,
    private readonly orderPush: OrderPushService,
    private readonly payoutNotices: PayoutNoticesService,
  ) {}

  /** Retries for the jobs the outbox relay adds (it starts at bootstrap, after this). */
  onModuleInit(): void {
    this.queues.setJobDefaults(ORDER_EVENTS_QUEUE, RETRIES);
  }

  async onApplicationBootstrap(): Promise<void> {
    this.queues.createWorker(
      ORDER_EVENTS_QUEUE,
      async (job: Job<OutboxEventMessage>) => {
        if (isPayoutAccountEventJob(job)) {
          return this.payoutNotices.handle(
            job.data.id,
            job.data.payload as unknown as PayoutAccountEventPayload,
          );
        }
        if (!isOrderEventJob(job)) {
          throw new Error(`Unknown job ${job.name} (${job.data.aggregateType})`);
        }
        // Chat notices and live updates were already written / broadcast by the API or the
        // worker in the transaction of the change; this writes the notification rows and pushes.
        return this.orderPush.handle(
          job.data.id,
          job.name as OrderOutboxEventType,
          job.data.payload as unknown as OrderEventPayload,
        );
      },
      { concurrency: 8 },
    );
    this.queues.createWorker(
      ORDERS_MAINTENANCE_QUEUE,
      async (job: Job) => {
        if (job.name === ORDER_TIMERS_JOB) return this.timers.run();
        throw new Error(`Unknown job ${job.name}`);
      },
      // One run at a time: two would only skip each other's locked rows.
      { concurrency: 1 },
    );
    await this.queues
      .queue(ORDERS_MAINTENANCE_QUEUE)
      .upsertJobScheduler(
        ORDER_TIMERS_JOB,
        { every: TIMERS_EVERY_MS },
        { name: ORDER_TIMERS_JOB, opts: REPEATING_JOB_OPTIONS },
      );
  }
}
