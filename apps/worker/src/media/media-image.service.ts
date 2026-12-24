import { Injectable, Logger } from '@nestjs/common';
import {
  imageVariantKeyFor,
  isPrivateMediaPurpose,
  mediaUploadKey,
  type StoredImageVariants,
} from '@bholtav/db';
import {
  IMAGE_VARIANTS,
  MAX_IMAGE_BYTES,
  MediaErrorCode,
  type ImageVariant,
} from '@bholtav/validation';
import { ImageChecksService } from '../moderation/image-checks.service.js';
import { processImage, UnsupportedImageError } from './image-processing.js';
import { MediaStorageService, ObjectTooLargeError } from './media-storage.service.js';
import { MediaRepository } from './media.repository.js';

export type ImageJobResult =
  | 'ready'
  /** Not processing any more (deleted, failed or already done): nothing to do. */
  | 'skipped'
  /** Refused (not a real image of the declared type, missing or too large); files are removed. */
  | 'rejected';

/**
 * Turns an uploaded original into the WebP sizes (public; for chat photos private, under
 * `private/chat-images/`, served only through short-lived signed links):
 * read (bounded) → verify the real type → re-encode without metadata → store → (listing photos:
 * perceptual hash + NSFW check, Step 19) → mark ready → delete the original. Safe to run twice for
 * the same media (at-least-once delivery).
 */
@Injectable()
export class MediaImageService {
  private readonly logger = new Logger('MediaImages');

  constructor(
    private readonly media: MediaRepository,
    private readonly storage: MediaStorageService,
    private readonly checks: ImageChecksService,
  ) {}

  /**
   * `finalAttempt`: the job's last try. Until then a failing NSFW provider makes the job retry; on
   * the last try the photo is marked `failed` for moderation and still becomes ready.
   */
  async process(mediaId: string, { finalAttempt = true } = {}): Promise<ImageJobResult> {
    const row = await this.media.find(mediaId);
    if (row?.status !== 'processing' || row.purpose === 'listing_video') return 'skipped';
    const purpose = row.purpose;

    let original: Buffer | undefined;
    try {
      original = await this.storage.read(mediaUploadKey(mediaId), MAX_IMAGE_BYTES);
    } catch (error) {
      if (!(error instanceof ObjectTooLargeError)) throw error;
      return this.reject(mediaId, MediaErrorCode.UnsupportedType, error.message);
    }
    if (original === undefined) {
      return this.reject(mediaId, MediaErrorCode.UploadMissing, 'original not found');
    }

    let image;
    try {
      image = await processImage(original, row.contentType, purpose);
    } catch (error) {
      if (!(error instanceof UnsupportedImageError)) throw error;
      return this.reject(mediaId, MediaErrorCode.UnsupportedType, error.message);
    }

    const visibility = isPrivateMediaPurpose(purpose) ? 'private' : 'public';
    const variants = {} as Record<ImageVariant, StoredImageVariants[ImageVariant]>;
    await Promise.all(
      IMAGE_VARIANTS.map(async (variant) => {
        const output = image.variants[variant];
        const key = imageVariantKeyFor(purpose, mediaId, variant);
        await this.storage.writeImage(key, output.data, visibility);
        variants[variant] = { key, width: output.width, height: output.height };
      }),
    );

    const checks =
      purpose === 'listing_photo'
        ? await this.checks.check(mediaId, image.variants.medium.data, { finalAttempt })
        : undefined;

    const ready = await this.media.markImageReady(mediaId, {
      width: image.width,
      height: image.height,
      variants,
      ...(checks === undefined ? {} : { checks }),
    });
    if (!ready) {
      // Deleted while we worked: its cleanup may already have run, so remove what we wrote.
      await this.storage.delete([
        mediaUploadKey(mediaId),
        ...IMAGE_VARIANTS.map((variant) => imageVariantKeyFor(purpose, mediaId, variant)),
      ]);
      return 'skipped';
    }
    await this.storage.delete([mediaUploadKey(mediaId)]);
    return 'ready';
  }

  /** Last attempt failed for an unexpected reason: give up so the owner sees the failure. */
  async giveUp(mediaId: string): Promise<void> {
    await this.media.markProcessingFailed(mediaId, MediaErrorCode.ProcessingFailed);
  }

  private async reject(
    mediaId: string,
    reason: MediaErrorCode,
    detail: string,
  ): Promise<ImageJobResult> {
    this.logger.warn(`Media ${mediaId} rejected (${reason}): ${detail}`);
    // The discard event removes the original.
    await this.media.markProcessingFailed(mediaId, reason);
    return 'rejected';
  }
}
