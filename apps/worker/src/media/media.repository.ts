import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  type Database,
  enqueueOutboxEvent,
  eq,
  inArray,
  media,
  type Media,
  MediaOutboxEvent,
  sql,
  type StoredImageVariants,
  type Tx,
} from '@bholtav/db';
import { type MediaErrorCode, phashToSigned } from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';
import type { ImageCheckResult } from '../moderation/image-checks.service.js';

export interface ReadyImage {
  readonly width: number;
  readonly height: number;
  readonly variants: StoredImageVariants;
  /** Listing photos (Step 19): perceptual hash and NSFW check. */
  readonly checks?: ImageCheckResult;
}

/** The media rows as the worker changes them. Every change is conditional on the current status. */
@Injectable()
export class MediaRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async find(id: string): Promise<Media | undefined> {
    const [row] = await this.database.primary.select().from(media).where(eq(media.id, id));
    return row;
  }

  /**
   * Processed image: `processing` → `ready`. False if the media is no longer processing (deleted
   * or failed meanwhile, or done by an earlier run): the caller then removes what it wrote.
   */
  async markImageReady(id: string, image: ReadyImage): Promise<boolean> {
    const { checks } = image;
    const updated = await this.database.primary
      .update(media)
      .set({
        status: 'ready',
        width: image.width,
        height: image.height,
        variants: image.variants,
        processedAt: sql`now()`,
        ...(checks === undefined
          ? {}
          : {
              phash: checks.phash === null ? null : phashToSigned(checks.phash),
              moderationStatus: checks.moderationStatus,
              nsfwConfidence: checks.nsfwConfidence,
              moderationLabels:
                checks.moderationLabels === null ? null : [...checks.moderationLabels],
              moderationCheckedAt: sql`now()`,
            }),
      })
      .where(and(eq(media.id, id), eq(media.status, 'processing')))
      .returning({ id: media.id });
    return updated.length > 0;
  }

  /** `processing` → `failed`, and schedules the removal of its files. False if not processing. */
  async markProcessingFailed(id: string, reason: MediaErrorCode): Promise<boolean> {
    return this.database.primary.transaction(async (tx) => {
      const updated = await tx
        .update(media)
        .set({ status: 'failed', failureReason: reason })
        .where(and(eq(media.id, id), eq(media.status, 'processing')))
        .returning({ id: media.id });
      if (updated.length === 0) return false;
      await this.discard(tx, id);
      return true;
    });
  }

  /**
   * Records the clip asset created for a trimmed video that is still processing. Returns
   * `recorded` when this asset is the media's clip (also when the webhook adopted it first), or
   * `unused` when the media is not processing any more or already has another clip: the caller
   * then deletes the asset it created.
   */
  async recordClipAsset(id: string, assetId: string): Promise<'recorded' | 'unused'> {
    return this.database.primary.transaction(async (tx) => {
      const [row] = await tx
        .select({ status: media.status, muxClipAssetId: media.muxClipAssetId })
        .from(media)
        .where(eq(media.id, id))
        .for('update');
      if (row?.muxClipAssetId === assetId) return 'recorded';
      if (row?.status !== 'processing' || row.muxClipAssetId !== null) return 'unused';
      await tx.update(media).set({ muxClipAssetId: assetId }).where(eq(media.id, id));
      return 'recorded';
    });
  }

  /**
   * Uploads never completed in time: `pending_upload` → `failed` (`media.upload_expired`), at most
   * `limit` per call. Rows locked by an API request right now are skipped (next run).
   */
  async expireUploads(reason: MediaErrorCode, limit: number): Promise<number> {
    return this.database.primary.transaction(async (tx) => {
      const due = await tx
        .select({ id: media.id })
        .from(media)
        .where(and(eq(media.status, 'pending_upload'), sql`${media.uploadExpiresAt} < now()`))
        .orderBy(media.uploadExpiresAt)
        .limit(limit)
        .for('update', { skipLocked: true });
      const ids = due.map((row) => row.id);
      if (ids.length === 0) return 0;
      await tx
        .update(media)
        .set({ status: 'failed', failureReason: reason })
        .where(inArray(media.id, ids));
      for (const id of ids) await this.discard(tx, id);
      return ids.length;
    });
  }

  private async discard(tx: Tx, id: string): Promise<void> {
    await enqueueOutboxEvent(tx, {
      aggregateType: 'media',
      aggregateId: id,
      eventType: MediaOutboxEvent.Discarded,
      payload: { mediaId: id },
    });
  }
}
