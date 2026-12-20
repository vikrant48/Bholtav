import { Inject, Injectable, Logger } from '@nestjs/common';
import type { VideoClipRequestedPayload } from '@bholtav/db';
import { MediaErrorCode } from '@bholtav/validation';
import { MediaRepository } from './media.repository.js';
import { MUX_API, type MuxApi, MuxRequestError } from './mux-api.js';

export type ClipJobResult =
  /** The clip asset was created and recorded; its webhook makes the media ready. */
  | 'requested'
  /** Nothing to do: the media is not processing any more, or its clip exists already. */
  | 'skipped'
  /** Mux refused the clip (e.g. the source is gone): the media failed. */
  | 'failed';

/**
 * Cuts the 5–10 second listing video out of a longer upload (Step 9, Mux clip): once the uploaded
 * source asset is ready, a new Mux asset is created from the window the seller picked. Safe to run
 * twice for the same media (at-least-once delivery): a clip that is not recorded is deleted again.
 */
@Injectable()
export class MediaVideoService {
  private readonly logger = new Logger('MediaVideos');

  constructor(
    private readonly media: MediaRepository,
    @Inject(MUX_API) private readonly mux: MuxApi | null,
  ) {}

  async createClip(request: VideoClipRequestedPayload): Promise<ClipJobResult> {
    const row = await this.media.find(request.mediaId);
    if (row?.status !== 'processing' || row.muxClipAssetId !== null) return 'skipped';
    if (this.mux === null) {
      throw new Error(
        `Media ${request.mediaId} needs a Mux clip but MUX_TOKEN_ID/SECRET are not set`,
      );
    }

    let assetId: string;
    try {
      ({ assetId } = await this.mux.createClip({
        sourceAssetId: request.sourceAssetId,
        startSeconds: request.startSeconds,
        endSeconds: request.endSeconds,
        passthrough: request.mediaId,
      }));
    } catch (error) {
      if (!(error instanceof MuxRequestError && error.permanent)) throw error;
      this.logger.warn(`Media ${request.mediaId}: ${error.message}; the video failed`);
      await this.media.markProcessingFailed(request.mediaId, MediaErrorCode.VideoFailed);
      return 'failed';
    }

    if ((await this.media.recordClipAsset(request.mediaId, assetId)) === 'recorded') {
      return 'requested';
    }
    // Deleted, failed or clipped by an earlier run meanwhile: this clip is not needed.
    await this.mux.deleteAsset(assetId);
    return 'skipped';
  }

  /** The last attempt failed: the video cannot be made, so it fails (and is cleaned up). */
  async giveUp(mediaId: string): Promise<void> {
    await this.media.markProcessingFailed(mediaId, MediaErrorCode.VideoFailed);
  }
}
