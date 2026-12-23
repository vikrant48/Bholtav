import { Injectable, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import {
  type OfferEventPayload,
  OfferOutboxEvent,
  type OfferOutboxEventType,
  type OutboxEventMessage,
} from '@bholtav/db';
import type { Job } from 'bullmq';
import { OfferPushService } from '../notifications/offer-push.service.js';
import { QueueService } from '../queue/queue.service.js';
import { OfferExpiryService } from './offer-expiry.service.js';
import { OfferListingEventsService } from './offer-listing-events.service.js';
import {
  EXPIRE_OFFERS_JOB,
  EXPIRE_RESERVATIONS_JOB,
  OFFER_EVENTS_QUEUE,
  OFFER_LISTING_EVENTS_QUEUE,
  OFFERS_MAINTENANCE_QUEUE,
} from './offer-queues.js';

const RETRIES = { attempts: 8, backoff: { type: 'exponential', delay: 5_000 } } as const;
const REPEATING_JOB_OPTIONS = { attempts: 1, removeOnComplete: 30, removeOnFail: 100 } as const;
/** Offers expire after hours: a sweep every minute is precise enough (brief §2: 24 h expiry job). */
const SWEEP_EVERY_MS = 60_000;

const OFFER_EVENT_TYPES: readonly string[] = Object.values(OfferOutboxEvent);

/** Whether a job is an `offer.*` outbox event. */
export function isOfferEventJob(job: Pick<Job<OutboxEventMessage>, 'name' | 'data'>): boolean {
  return OFFER_EVENT_TYPES.includes(job.name) && job.data.aggregateType === 'negotiation';
}

/** The jobs of bargaining (Step 15): expiry sweeps, listing changes and offer events. */
@Injectable()
export class OffersProcessor implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly queues: QueueService,
    private readonly expiry: OfferExpiryService,
    private readonly listingEvents: OfferListingEventsService,
    private readonly offerPush: OfferPushService,
  ) {}

  /** Retries for the jobs the outbox relay adds (it starts at bootstrap, after this). */
  onModuleInit(): void {
    this.queues.setJobDefaults(OFFER_EVENTS_QUEUE, RETRIES);
    this.queues.setJobDefaults(OFFER_LISTING_EVENTS_QUEUE, RETRIES);
  }

  async onApplicationBootstrap(): Promise<void> {
    this.queues.createWorker(
      OFFER_EVENTS_QUEUE,
      async (job: Job<OutboxEventMessage>) => {
        if (!isOfferEventJob(job)) {
          throw new Error(`Unknown job ${job.name} (${job.data.aggregateType})`);
        }
        // Live updates were already broadcast after the commit by the API or the worker; this
        // writes the notification center rows and sends the pushes (idempotent per event).
        return this.offerPush.handle(
          job.data.id,
          job.name as OfferOutboxEventType,
          job.data.payload as unknown as OfferEventPayload,
        );
      },
      { concurrency: 8 },
    );
    this.queues.createWorker(
      OFFER_LISTING_EVENTS_QUEUE,
      async (job: Job<OutboxEventMessage>) => {
        if (job.data.aggregateType !== 'listing') {
          throw new Error(`Unknown job ${job.name} (${job.data.aggregateType})`);
        }
        return this.listingEvents.handleListingEvent(job.name, job.data.aggregateId);
      },
      { concurrency: 4 },
    );
    this.queues.createWorker(
      OFFERS_MAINTENANCE_QUEUE,
      async (job: Job) => {
        if (job.name === EXPIRE_OFFERS_JOB) return this.expiry.expireOffers();
        if (job.name === EXPIRE_RESERVATIONS_JOB) return this.expiry.expireReservations();
        throw new Error(`Unknown job ${job.name}`);
      },
      // One sweep at a time: two would only skip each other's locked rows.
      { concurrency: 1 },
    );
    const maintenance = this.queues.queue(OFFERS_MAINTENANCE_QUEUE);
    await maintenance.upsertJobScheduler(
      EXPIRE_OFFERS_JOB,
      { every: SWEEP_EVERY_MS },
      { name: EXPIRE_OFFERS_JOB, opts: REPEATING_JOB_OPTIONS },
    );
    await maintenance.upsertJobScheduler(
      EXPIRE_RESERVATIONS_JOB,
      { every: SWEEP_EVERY_MS },
      { name: EXPIRE_RESERVATIONS_JOB, opts: REPEATING_JOB_OPTIONS },
    );
  }
}
