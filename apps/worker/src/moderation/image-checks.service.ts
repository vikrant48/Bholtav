import { Inject, Injectable, Logger } from '@nestjs/common';
import type { StoredModerationLabel } from '@bholtav/db';
import type { ImageModerationStatus } from '@bholtav/validation';
import sharp from 'sharp';
import {
  IMAGE_MODERATION_PROVIDER,
  type ImageModerationProvider,
} from './image-moderation.provider.js';
import { perceptualHash } from './phash.js';

/** What the checks of one listing photo found (stored on the media row). */
export interface ImageCheckResult {
  /** Unsigned 64-bit perceptual hash; null when it could not be computed. */
  readonly phash: bigint | null;
  readonly moderationStatus: Exclude<ImageModerationStatus, 'pending'>;
  /** 0–100; null unless checked. */
  readonly nsfwConfidence: number | null;
  readonly moderationLabels: readonly StoredModerationLabel[] | null;
}

/** JPEG quality of the copy sent to the provider (in memory only, never stored). */
const PROVIDER_JPEG_QUALITY = 85;

/**
 * The checks of a listing photo (Step 19), run by the image job before the photo is ready: the
 * perceptual hash (duplicate photos across accounts) and the NSFW check through the
 * `ImageModerationProvider`. Without a provider (local development) the NSFW check is skipped and
 * logged. A provider error is retried by the job; on its last attempt the photo is marked `failed`
 * (its listing then goes to a moderator instead of being approved).
 */
@Injectable()
export class ImageChecksService {
  private readonly logger = new Logger('ImageChecks');

  constructor(
    @Inject(IMAGE_MODERATION_PROVIDER) private readonly provider: ImageModerationProvider | null,
  ) {}

  /**
   * Checks a photo from its processed medium size (WebP). Throws only for a provider error while
   * `finalAttempt` is false (so the job retries).
   */
  async check(
    mediaId: string,
    medium: Buffer,
    { finalAttempt }: { readonly finalAttempt: boolean },
  ): Promise<ImageCheckResult> {
    let phash: bigint | null = null;
    try {
      phash = await perceptualHash(medium);
    } catch (error) {
      this.logger.warn(`Media ${mediaId}: no perceptual hash (${describe(error)})`);
    }

    if (this.provider === null) {
      this.logger.log(`Media ${mediaId}: NSFW check skipped (no image moderation provider)`);
      return { phash, moderationStatus: 'skipped', nsfwConfidence: null, moderationLabels: null };
    }
    try {
      const jpeg = await sharp(medium).jpeg({ quality: PROVIDER_JPEG_QUALITY }).toBuffer();
      const result = await this.provider.moderate(jpeg);
      return {
        phash,
        moderationStatus: 'checked',
        nsfwConfidence: result.nsfwConfidence,
        moderationLabels: [...result.labels],
      };
    } catch (error) {
      if (!finalAttempt) throw error;
      this.logger.error(
        `Media ${mediaId}: NSFW check failed (${this.provider.name}): ${describe(error)}`,
      );
      return { phash, moderationStatus: 'failed', nsfwConfidence: null, moderationLabels: null };
    }
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
