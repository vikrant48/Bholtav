import {
  type Media as MediaRow,
  muxStreamUrl,
  muxThumbnailUrl,
  publicMediaUrl,
  type StoredImageVariant,
} from '@bholtav/db';
import type { Media } from '@bholtav/validation';

/**
 * The API view of a media item. URLs are only built for `ready` media, so an unprocessed upload
 * (which may still contain EXIF/GPS data) can never be linked.
 */
export function toMedia(row: MediaRow, publicBaseUrl: string): Media {
  const ready = row.status === 'ready';
  const variant = (stored: StoredImageVariant) => ({
    url: publicMediaUrl(publicBaseUrl, stored.key),
    width: stored.width,
    height: stored.height,
  });
  return {
    id: row.id,
    purpose: row.purpose,
    status: row.status,
    failureReason: row.failureReason,
    image:
      ready && row.variants !== null && row.width !== null && row.height !== null
        ? {
            width: row.width,
            height: row.height,
            variants: {
              thumb: variant(row.variants.thumb),
              medium: variant(row.variants.medium),
              large: variant(row.variants.large),
            },
          }
        : null,
    video:
      ready && row.muxPlaybackId !== null && row.durationSeconds !== null
        ? {
            playbackId: row.muxPlaybackId,
            durationSeconds: row.durationSeconds,
            streamUrl: muxStreamUrl(row.muxPlaybackId),
            thumbnailUrl: muxThumbnailUrl(row.muxPlaybackId),
          }
        : null,
    createdAt: row.createdAt.toISOString(),
  };
}
