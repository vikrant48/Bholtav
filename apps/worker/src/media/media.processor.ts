import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import {
  MediaOutboxEvent,
  type OutboxEventMessage,
  videoAssetUnusedPayloadSchema,
  videoClipRequestedPayloadSchema,
} from '@bholtav/db';
import type { Job } from 'bullmq';
import { ENV, type Env } from '../config/env.js';
import { QueueService } from '../queue/queue.service.js';
import { MediaCleanupService } from './media-cleanup.service.js';
import { MediaImageService } from './media-image.service.js';
import { MediaVideoService } from './media-video.service.js';

/** Queues fed by the outbox relay (routes in outbox.routes.ts). */
export const MEDIA_IMAGES_QUEUE = 'media-images';
export const MEDIA_CLEANUP_QUEUE = 'media-cleanup';
/** Mux clips of trimmed listing videos (Step 9). */
export const MEDIA_VIDEOS_QUEUE = 'media-videos';
/** Repeating job on the cleanup queue: fail uploads that were never completed. */
export const EXPIRE_UPLOADS_JOB = 'expire-uploads';

const RETRIES = { attempts: 5, backoff: { type: 'exponential', delay: 10_000 } } as const;

/** The media ID of an outbox event job (`aggregateId`, the same as `payload.mediaId`). */
function mediaIdOf(job: Job<OutboxEventMessage>): string {
  if (job.data.aggregateType !== 'media') {
    throw new Error(`Job ${job.id ?? '?'} is not about media (${job.data.aggregateType})`);
  }
  return job.data.aggregateId;
}

/** The payload of a media outbox event job, checked against its schema. */
function payloadOf<T extends { readonly mediaId: string }>(
  job: Job<OutboxEventMessage>,
  schema: { parse(value: unknown): T },
): T {
  const payload = schema.parse(job.data.payload);
  if (payload.mediaId !== mediaIdOf(job)) {
    throw new Error(`Job ${job.id ?? '?'}: payload media ID does not match the event`);
  }
  return payload;
}

function isLastAttempt(job: Job): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

@Injectable()
export class MediaProcessor implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly queues: QueueService,
    private readonly images: MediaImageService,
    private readonly videos: MediaVideoService,
    private readonly cleanup: MediaCleanupService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Retries for the jobs the outbox relay adds (it starts at bootstrap, after this). */
  onModuleInit(): void {
    this.queues.setJobDefaults(MEDIA_IMAGES_QUEUE, RETRIES);
    this.queues.setJobDefaults(MEDIA_CLEANUP_QUEUE, RETRIES);
    this.queues.setJobDefaults(MEDIA_VIDEOS_QUEUE, RETRIES);
  }

  async onApplicationBootstrap(): Promise<void> {
    this.queues.createWorker(
      MEDIA_IMAGES_QUEUE,
      async (job: Job<OutboxEventMessage>) => {
        if (job.name !== MediaOutboxEvent.ImageUploaded) throw new Error(`Unknown job ${job.name}`);
        const mediaId = mediaIdOf(job);
        try {
          return await this.images.process(mediaId, { finalAttempt: isLastAttempt(job) });
        } catch (error) {
          if (isLastAttempt(job)) await this.images.giveUp(mediaId);
          throw error;
        }
      },
      { concurrency: this.env.MEDIA_IMAGE_CONCURRENCY },
    );

    this.queues.createWorker(
      MEDIA_VIDEOS_QUEUE,
      async (job: Job<OutboxEventMessage>) => {
        if (job.name !== MediaOutboxEvent.VideoClipRequested) {
          throw new Error(`Unknown job ${job.name}`);
        }
        const request = payloadOf(job, videoClipRequestedPayloadSchema);
        try {
          return await this.videos.createClip(request);
        } catch (error) {
          if (isLastAttempt(job)) await this.videos.giveUp(request.mediaId);
          throw error;
        }
      },
      { concurrency: 4 },
    );

    this.queues.createWorker(
      MEDIA_CLEANUP_QUEUE,
      async (job: Job) => {
        if (job.name === EXPIRE_UPLOADS_JOB) return this.cleanup.expireUploads();
        if (job.name === MediaOutboxEvent.Discarded) {
          return this.cleanup.discard(mediaIdOf(job as Job<OutboxEventMessage>));
        }
        if (job.name === MediaOutboxEvent.VideoAssetUnused) {
          return this.cleanup.deleteUnusedAsset(
            payloadOf(job as Job<OutboxEventMessage>, videoAssetUnusedPayloadSchema),
          );
        }
        throw new Error(`Unknown job ${job.name}`);
      },
      { concurrency: 4 },
    );

    await this.queues.queue(MEDIA_CLEANUP_QUEUE).upsertJobScheduler(
      EXPIRE_UPLOADS_JOB,
      { every: 10 * 60_000 },
      {
        name: EXPIRE_UPLOADS_JOB,
        opts: { attempts: 1, removeOnComplete: 30, removeOnFail: 100 },
      },
    );
  }
}
