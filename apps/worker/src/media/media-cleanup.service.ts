import { Inject, Injectable } from '@nestjs/common';
import {
  imageVariantKey,
  imageVariantKeyFor,
  mediaUploadKey,
  privateImageVariantKey,
  type VideoAssetUnusedPayload,
} from '@bholtav/db';
import { IMAGE_VARIANTS, MediaErrorCode } from '@bholtav/validation';
import { MediaStorageService } from './media-storage.service.js';
import { MediaRepository } from './media.repository.js';
import { MUX_API, type MuxApi } from './mux-api.js';

/** Uploads expired per sweep run (the next run continues). */
export const EXPIRE_BATCH_SIZE = 500;

/**
 * Removes the files of media that was deleted or failed: the private original, the WebP sizes
 * (public, or private for chat photos), and for videos the Mux assets (the uploaded one and, for
 * trimmed videos, the clip) or the unused direct upload. Also deletes single Mux assets a video no
 * longer needs. Idempotent.
 */
@Injectable()
export class MediaCleanupService {
  constructor(
    private readonly media: MediaRepository,
    private readonly storage: MediaStorageService,
    @Inject(MUX_API) private readonly mux: MuxApi | null,
  ) {}

  async discard(mediaId: string): Promise<'removed' | 'skipped'> {
    const row = await this.media.find(mediaId);
    // A discard event is only written for deleted/failed media; anything else is a stale event.
    if (row !== undefined && row.status !== 'deleted' && row.status !== 'failed') return 'skipped';

    // Without the row its purpose is unknown: remove both the public and the private sizes.
    const variantKeys =
      row === undefined
        ? IMAGE_VARIANTS.flatMap((variant) => [
            imageVariantKey(mediaId, variant),
            privateImageVariantKey(mediaId, variant),
          ])
        : IMAGE_VARIANTS.map((variant) => imageVariantKeyFor(row.purpose, mediaId, variant));
    await this.storage.delete([mediaUploadKey(mediaId), ...variantKeys]);
    if (
      row === undefined ||
      (row.muxAssetId === null && row.muxClipAssetId === null && row.muxUploadId === null)
    ) {
      return 'removed';
    }

    const mux = this.requireMux(mediaId);
    if (row.muxAssetId === null && row.muxClipAssetId === null && row.muxUploadId !== null) {
      await mux.cancelUpload(row.muxUploadId);
    }
    if (row.muxAssetId !== null) await mux.deleteAsset(row.muxAssetId);
    if (row.muxClipAssetId !== null) await mux.deleteAsset(row.muxClipAssetId);
    return 'removed';
  }

  /**
   * Deletes one Mux asset of a video that does not need it: the uploaded source once its clip is
   * served, or a duplicate clip. Skipped while the asset is still in use (a stale event).
   */
  async deleteUnusedAsset(event: VideoAssetUnusedPayload): Promise<'removed' | 'skipped'> {
    const row = await this.media.find(event.mediaId);
    if (row !== undefined && row.status !== 'deleted' && row.status !== 'failed') {
      const trimmed = row.clipStartSeconds !== null;
      const served = trimmed ? row.muxClipAssetId : row.muxAssetId;
      // The source of a trimmed video is needed until its clip is ready.
      const sourceNeeded = trimmed && row.status !== 'ready' && row.muxAssetId === event.assetId;
      if (served === event.assetId || sourceNeeded) return 'skipped';
    }
    await this.requireMux(event.mediaId).deleteAsset(event.assetId);
    return 'removed';
  }

  /** Marks uploads that were never completed in time as failed (their files are then removed). */
  async expireUploads(): Promise<number> {
    return this.media.expireUploads(MediaErrorCode.UploadExpired, EXPIRE_BATCH_SIZE);
  }

  private requireMux(mediaId: string): MuxApi {
    if (this.mux === null) {
      throw new Error(`Media ${mediaId} has a Mux video but MUX_TOKEN_ID/SECRET are not set`);
    }
    return this.mux;
  }
}
