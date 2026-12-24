import type { MediaPurpose } from '@bholtav/shared-types';
import { z } from 'zod';
import type { StoredImageVariants } from './schema/media.js';

/*
 * Where media files live, shared by the API (issues upload URLs, builds public URLs) and the worker
 * (reads uploads, writes processed images). One bucket:
 *
 *   uploads/<mediaId>                           original upload: private, deleted after processing
 *   images/<mediaId>/<size>.webp                processed image: public (CDN), no EXIF/GPS metadata
 *   private/chat-images/<mediaId>/<size>.webp   processed chat photo (Step 14): private, served
 *                                               only through short-lived presigned GET URLs
 *
 * Only `images/` is ever readable without credentials: by exact file name through a MinIO policy
 * (production: infra/prod/minio/public-images.json, no listing; behind Cloudflare, brief 8.27).
 * Never expose `private/` through the CDN or a bucket policy.
 */

const booleanFromString = z.enum(['true', 'false']).transform((value) => value === 'true');

/** Environment variables for the media bucket. Spread into a service's env schema. */
export const storageEnvShape = {
  S3_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/)
    .default('bholtav-media'),
  S3_REGION: z.string().min(1).default('ap-south-1'),
  /** Custom endpoint (MinIO locally). Unset in production: AWS S3. */
  S3_ENDPOINT: z.url().optional(),
  /**
   * Storage endpoint as clients reach it, used in upload URLs (e.g. `http://10.0.2.2:9000` for the
   * Android emulator). Defaults to S3_ENDPOINT.
   */
  S3_PUBLIC_ENDPOINT: z.url().optional(),
  /** MinIO needs path-style URLs (`host/bucket/key`). */
  S3_FORCE_PATH_STYLE: booleanFromString.default(false),
  /** Static credentials (MinIO). Unset only on AWS, where the task's IAM role is used. */
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  /** Base URL that serves `images/…` (production: the media host), without a trailing slash. */
  MEDIA_PUBLIC_BASE_URL: z.url().transform((value) => value.replace(/\/+$/, '')),
};

export const storageEnvSchema = z
  .object(storageEnvShape)
  .refine(
    (env) => (env.S3_ACCESS_KEY_ID === undefined) === (env.S3_SECRET_ACCESS_KEY === undefined),
    { error: 'Set both S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, or neither' },
  );
export type StorageEnv = z.infer<typeof storageEnvSchema>;

/**
 * Outbox events about media (written by the API, consumed by the worker; routes in
 * apps/worker/src/outbox/outbox.routes.ts). The aggregate ID is the media ID; payloads below.
 */
export const MediaOutboxEvent = {
  /** An image upload was completed: verify, strip metadata, make WebP sizes. `{ mediaId }` */
  ImageUploaded: 'media.image_uploaded',
  /**
   * Media deleted by its owner or failed: delete its files (storage objects, Mux assets or the
   * unused upload). `{ mediaId }`
   */
  Discarded: 'media.discarded',
  /**
   * The uploaded source of a trimmed video is ready: ask Mux for a clip asset of the window.
   * `VideoClipRequestedPayload`
   */
  VideoClipRequested: 'media.video_clip_requested',
  /**
   * A Mux asset of the media is no longer needed (the source once its clip is ready, or a duplicate
   * clip): delete it at Mux. `VideoAssetUnusedPayload`
   */
  VideoAssetUnused: 'media.video_asset_unused',
} as const;
export type MediaOutboxEventType = (typeof MediaOutboxEvent)[keyof typeof MediaOutboxEvent];

/** Payload of `media.video_clip_requested`. */
export const videoClipRequestedPayloadSchema = z.strictObject({
  mediaId: z.uuid(),
  sourceAssetId: z.string().min(1).max(200),
  startSeconds: z.number().nonnegative(),
  endSeconds: z.number().positive(),
});
export type VideoClipRequestedPayload = z.infer<typeof videoClipRequestedPayloadSchema>;

/** Payload of `media.video_asset_unused`. */
export const videoAssetUnusedPayloadSchema = z.strictObject({
  mediaId: z.uuid(),
  assetId: z.string().min(1).max(200),
});
export type VideoAssetUnusedPayload = z.infer<typeof videoAssetUnusedPayloadSchema>;

/** Object key of an original upload (private). */
export function mediaUploadKey(mediaId: string): string {
  return `uploads/${mediaId}`;
}

/** Object key of a processed image size (public). */
export function imageVariantKey(mediaId: string, variant: keyof StoredImageVariants): string {
  return `images/${mediaId}/${variant}.webp`;
}

/** Key prefix of processed images that are never public (chat photos). */
export const PRIVATE_IMAGE_PREFIX = 'private/chat-images/';

/** Media purposes whose processed images stay private (presigned GET URLs, members only). */
export function isPrivateMediaPurpose(purpose: MediaPurpose): boolean {
  return purpose === 'chat_image';
}

/** Object key of a processed chat photo size (private). */
export function privateImageVariantKey(
  mediaId: string,
  variant: keyof StoredImageVariants,
): string {
  return `${PRIVATE_IMAGE_PREFIX}${mediaId}/${variant}.webp`;
}

/** Object key of a processed image size: public, or private for chat photos. */
export function imageVariantKeyFor(
  purpose: MediaPurpose,
  mediaId: string,
  variant: keyof StoredImageVariants,
): string {
  return isPrivateMediaPurpose(purpose)
    ? privateImageVariantKey(mediaId, variant)
    : imageVariantKey(mediaId, variant);
}

/** Public URL of a processed image. */
export function publicMediaUrl(baseUrl: string, key: string): string {
  if (!key.startsWith('images/')) throw new Error(`Not a public media key: ${key}`);
  return `${baseUrl}/${key}`;
}

/** HLS stream and poster image of a Mux playback ID (public playback policy). */
export function muxStreamUrl(playbackId: string): string {
  return `https://stream.mux.com/${encodeURIComponent(playbackId)}.m3u8`;
}
export function muxThumbnailUrl(playbackId: string): string {
  return `https://image.mux.com/${encodeURIComponent(playbackId)}/thumbnail.webp?time=1`;
}
