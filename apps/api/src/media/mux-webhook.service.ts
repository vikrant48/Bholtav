import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { Media as MediaRow, Tx } from '@bholtav/db';
import {
  MAX_SOURCE_VIDEO_SECONDS,
  MAX_VIDEO_SECONDS,
  MediaErrorCode,
  MIN_VIDEO_SECONDS,
  VIDEO_DURATION_TOLERANCE_SECONDS,
} from '@bholtav/validation';
import { z } from 'zod';
import { ENV, type Env } from '../config/env.js';
import { MediaRepository } from './media.repository.js';
import { verifyMuxSignature } from './mux-signature.js';

/** The parts of a Mux webhook we read (https://docs.mux.com/core/listen-for-webhooks). */
const muxEventSchema = z.looseObject({
  id: z.string().min(1).max(200),
  type: z.string().min(1).max(200),
  data: z.looseObject({
    id: z.string().max(200).optional(),
    asset_id: z.string().max(200).optional(),
    upload_id: z.string().max(200).optional(),
    passthrough: z.string().max(200).optional(),
    /** Set on clip assets: the asset they were cut from. */
    source_asset_id: z.string().max(200).optional(),
    duration: z.number().nonnegative().optional(),
    playback_ids: z
      .array(z.looseObject({ id: z.string().max(200), policy: z.string() }))
      .optional(),
    new_asset_settings: z.looseObject({ passthrough: z.string().max(200).optional() }).optional(),
  }),
});
type MuxEvent = z.output<typeof muxEventSchema>;
type MuxEventData = MuxEvent['data'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a measured duration counts as 5–10 seconds (encoders round slightly). */
export function isAllowedVideoDuration(seconds: number): boolean {
  return (
    seconds >= MIN_VIDEO_SECONDS - VIDEO_DURATION_TOLERANCE_SECONDS &&
    seconds <= MAX_VIDEO_SECONDS + VIDEO_DURATION_TOLERANCE_SECONDS
  );
}

/**
 * Whether the uploaded source of a trimmed video can be cut: at most MAX_SOURCE_VIDEO_SECONDS long
 * and long enough to contain the window (encoders round, hence the tolerance).
 */
export function isAllowedSourceDuration(seconds: number, clipEndSeconds: number): boolean {
  return (
    seconds <= MAX_SOURCE_VIDEO_SECONDS + VIDEO_DURATION_TOLERANCE_SECONDS &&
    seconds + VIDEO_DURATION_TOLERANCE_SECONDS >= clipEndSeconds
  );
}

/**
 * Applies Mux video webhooks to `media` (brief §5: signature verified, idempotent).
 *
 * - `video.upload.asset_created`: remember the asset ID; the video is processing.
 * - `video.asset.ready` of the uploaded asset:
 *   - whole video (no clip window): enforce 5–10 s; then save the public playback ID (ready), or
 *     fail it and delete the asset;
 *   - trimmed video: check the source contains the window (and is at most
 *     MAX_SOURCE_VIDEO_SECONDS long), then ask the worker to create the clip asset.
 * - `video.asset.ready` of the clip asset (it carries `source_asset_id` and our passthrough):
 *   enforce 5–10 s; save the clip's playback ID (ready) and delete the source asset. A clip the
 *   media does not use (a duplicate from a retried job) is deleted.
 * - `video.asset.errored`, `video.upload.errored`, `video.upload.cancelled`: fail it.
 *
 * Each delivery is recorded in `webhook_events` in the same transaction, so Mux retries are no-ops.
 * Failing or deleting media schedules the removal of all its Mux assets (source and clip).
 */
@Injectable()
export class MuxWebhookService {
  private readonly logger = new Logger(MuxWebhookService.name);

  constructor(
    private readonly repository: MediaRepository,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async handle(signature: string | undefined, rawBody: Buffer | undefined): Promise<void> {
    const secret = this.env.MUX_WEBHOOK_SECRET;
    if (
      secret === undefined ||
      rawBody === undefined ||
      !verifyMuxSignature(signature, rawBody, secret)
    ) {
      throw new UnauthorizedException('webhook.signature_invalid');
    }
    let event: MuxEvent;
    try {
      event = muxEventSchema.parse(JSON.parse(rawBody.toString('utf8')));
    } catch {
      throw new BadRequestException('webhook.payload_invalid');
    }
    await this.repository.primary.transaction(async (tx) => {
      if (!(await this.repository.claimWebhookEvent(tx, event.id, event.type))) return;
      const data = event.data;
      const passthrough = data.passthrough ?? data.new_asset_settings?.passthrough;
      const isUpload = event.type.startsWith('video.upload.');
      const video = await this.repository.lockVideo(tx, {
        ...(passthrough !== undefined && UUID.test(passthrough) ? { mediaId: passthrough } : {}),
        ...(isUpload && data.id !== undefined ? { muxUploadId: data.id } : {}),
        ...(!isUpload && data.upload_id !== undefined ? { muxUploadId: data.upload_id } : {}),
        ...(!isUpload && data.id !== undefined ? { muxAssetId: data.id } : {}),
      });
      if (video === undefined) {
        this.logger.warn(`Mux ${event.type} ${event.id}: no matching media; ignored`);
        return;
      }
      const assetId = isUpload ? data.asset_id : data.id;
      if (!isUpload && assetId !== undefined && isClipAssetEvent(video, assetId, data)) {
        await this.applyClipEvent(tx, event.type, video, assetId, data);
        return;
      }
      const open = video.status === 'pending_upload' || video.status === 'processing';
      // Deleted or failed before Mux finished: its asset must be removed too.
      const discarded = video.status === 'deleted' || video.status === 'failed';

      switch (event.type) {
        case 'video.upload.asset_created':
          if (assetId !== undefined && video.muxAssetId === null) {
            await this.repository.updateVideo(tx, video.id, { muxAssetId: assetId }, false);
          }
          if (video.status === 'pending_upload') await this.repository.markProcessing(tx, video.id);
          if (discarded) await this.repository.discardAgain(tx, video.id);
          return;
        case 'video.asset.ready': {
          if (assetId !== undefined && video.muxAssetId === null) {
            await this.repository.updateVideo(tx, video.id, { muxAssetId: assetId }, false);
          }
          if (discarded) await this.repository.discardAgain(tx, video.id);
          if (!open) return;
          if (video.clipStartSeconds !== null && video.clipEndSeconds !== null) {
            await this.sourceReady(tx, video, video.muxAssetId ?? assetId ?? null, data.duration, {
              startSeconds: video.clipStartSeconds,
              endSeconds: video.clipEndSeconds,
            });
            return;
          }
          await this.servedAssetReady(tx, video.id, data);
          return;
        }
        case 'video.asset.errored':
        case 'video.upload.errored':
        case 'video.upload.cancelled':
          if (open) await this.repository.markFailed(tx, video.id, MediaErrorCode.VideoFailed);
          return;
        default:
          return; // other events (e.g. video.asset.created) need no action
      }
    });
  }

  /**
   * The uploaded source of a trimmed video is ready: check it contains the window, then ask for the
   * clip (once: not again when a clip asset is already recorded).
   */
  private async sourceReady(
    tx: Tx,
    video: MediaRow,
    sourceAssetId: string | null,
    duration: number | undefined,
    clip: { startSeconds: number; endSeconds: number },
  ): Promise<void> {
    if (video.status === 'pending_upload') await this.repository.markProcessing(tx, video.id);
    if (video.muxClipAssetId !== null) return;
    if (duration === undefined || sourceAssetId === null) {
      await this.repository.markFailed(tx, video.id, MediaErrorCode.VideoFailed);
      return;
    }
    if (!isAllowedSourceDuration(duration, clip.endSeconds)) {
      await this.repository.markFailed(tx, video.id, MediaErrorCode.VideoDurationOutOfRange);
      return;
    }
    await this.repository.requestClip(tx, {
      mediaId: video.id,
      sourceAssetId,
      startSeconds: clip.startSeconds,
      // Within the tolerance the window may end just after the measured end: cut to the end.
      endSeconds: Math.min(clip.endSeconds, duration),
    });
  }

  /** The asset that is served (the whole upload, or the clip) is ready: enforce 5–10 s. */
  private async servedAssetReady(tx: Tx, mediaId: string, data: MuxEventData): Promise<boolean> {
    const duration = data.duration;
    const playback = data.playback_ids?.find((id) => id.policy === 'public');
    if (duration === undefined || playback === undefined) {
      await this.repository.markFailed(tx, mediaId, MediaErrorCode.VideoFailed);
      return false;
    }
    if (!isAllowedVideoDuration(duration)) {
      await this.repository.markFailed(tx, mediaId, MediaErrorCode.VideoDurationOutOfRange);
      return false;
    }
    await this.repository.updateVideo(
      tx,
      mediaId,
      { muxPlaybackId: playback.id, durationSeconds: duration },
      true,
    );
    return true;
  }

  /** An event about a clip asset (created by the worker from the uploaded source). */
  private async applyClipEvent(
    tx: Tx,
    type: string,
    video: MediaRow,
    assetId: string,
    data: MuxEventData,
  ): Promise<void> {
    const open = video.status === 'pending_upload' || video.status === 'processing';
    const discarded = video.status === 'deleted' || video.status === 'failed';
    const recorded = video.muxClipAssetId === assetId;
    // The clip's ready event can arrive before the worker has stored its ID: adopt it then.
    const adoptable =
      !recorded && video.muxClipAssetId === null && open && video.clipStartSeconds !== null;
    const final = type === 'video.asset.ready' || type === 'video.asset.errored';

    if (!recorded && !adoptable) {
      // A clip this media does not use (a duplicate, or one made after the media moved on).
      if (final) await this.repository.discardAsset(tx, { mediaId: video.id, assetId });
      return;
    }
    if (!final) return;
    if (adoptable) {
      await this.repository.updateVideo(tx, video.id, { muxClipAssetId: assetId }, false);
    }
    if (discarded) {
      await this.repository.discardAgain(tx, video.id);
      return;
    }
    if (!open) return;
    if (type === 'video.asset.errored') {
      await this.repository.markFailed(tx, video.id, MediaErrorCode.VideoFailed);
      return;
    }
    if (await this.servedAssetReady(tx, video.id, data)) {
      // The clip is served from now on: the uploaded source is not needed any more.
      const sourceAssetId = video.muxAssetId ?? data.source_asset_id;
      if (sourceAssetId !== undefined) {
        await this.repository.discardAsset(tx, { mediaId: video.id, assetId: sourceAssetId });
      }
    }
  }
}

/**
 * Whether an asset event is about a clip asset of the media: Mux sets `source_asset_id` on clips,
 * and a clip already recorded is known by its ID.
 */
function isClipAssetEvent(video: MediaRow, assetId: string, data: MuxEventData): boolean {
  if (assetId === video.muxClipAssetId) return true;
  return (
    data.source_asset_id !== undefined &&
    assetId !== video.muxAssetId &&
    data.upload_id === undefined
  );
}
