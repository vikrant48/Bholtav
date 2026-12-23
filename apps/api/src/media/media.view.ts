import {
  isPrivateMediaPurpose,
  type Media as MediaRow,
  muxStreamUrl,
  muxThumbnailUrl,
  publicMediaUrl,
  type StoredImageVariant,
} from '@bholtav/db';
import type { Media } from '@bholtav/validation';

/** Signed links to the sizes of a private image (chat photos), made by the caller. */
export interface PrivateImageUrls {
  readonly thumb: string;
  readonly medium: string;
  readonly large: string;
}

/**
 * The API view of a media item. URLs are only built for `ready` media, so an unprocessed upload
 * (which may still contain EXIF/GPS data) can never be linked.
 *
 * Private images (chat photos) are never linked through the public CDN: their links are the
 * signed `privateUrls` (made by the caller for the owner), or no image at all without them.
 */
export function toMedia(
  row: MediaRow,
  publicBaseUrl: string,
  privateUrls?: PrivateImageUrls,
): Media {
  const isPrivate = isPrivateMediaPurpose(row.purpose);
  const ready = row.status === 'ready' && (!isPrivate || privateUrls !== undefined);
  const variant = (stored: StoredImageVariant, size: keyof PrivateImageUrls) => ({
    url:
      isPrivate && privateUrls !== undefined
        ? privateUrls[size]
        : publicMediaUrl(publicBaseUrl, stored.key),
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
              thumb: variant(row.variants.thumb, 'thumb'),
              medium: variant(row.variants.medium, 'medium'),
              large: variant(row.variants.large, 'large'),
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
