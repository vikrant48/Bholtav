import { MEDIA_PURPOSES, MEDIA_STATUSES, type MediaPurpose } from '@bholtav/shared-types';
import { z } from 'zod';
import { ValidationMessage } from './messages.js';

/*
 * Media uploads (brief §5: presigned URLs, type/size checks, EXIF/GPS removed).
 * Clients check these limits before uploading; the API checks them again when it issues the upload
 * URL, storage enforces the size, and the worker checks the real file type from its bytes.
 */

/** Image types accepted for upload (iPhone HEIC: the apps convert to JPEG before uploading). */
export const IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** Video types accepted for upload (Mux transcodes them). */
export const VIDEO_CONTENT_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'] as const;

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 150 * 1024 * 1024;

/** The listing video must be 5–10 seconds (brief §2). */
export const MIN_VIDEO_SECONDS = 5;
export const MAX_VIDEO_SECONDS = 10;
/** Encoders round: a "10 second" clip often measures 10.03 s. */
export const VIDEO_DURATION_TOLERANCE_SECONDS = 0.5;
/**
 * Longest video a seller can upload to cut the 5–10 second clip from (Step 9, Mux clip). Three
 * minutes covers a phone recording of the item (the apps' camera stops at 60 s) and a picked video,
 * while keeping uploads (at most MAX_VIDEO_BYTES) and Mux processing of the source small.
 */
export const MAX_SOURCE_VIDEO_SECONDS = 180;
/** Rounding slack when checking a clip's length (players report fractional seconds). */
const CLIP_LENGTH_EPSILON_SECONDS = 0.001;

/** Processed image sizes (WebP). Listing photos keep their aspect ratio; avatars are square. */
export const IMAGE_VARIANTS = ['thumb', 'medium', 'large'] as const;
export type ImageVariant = (typeof IMAGE_VARIANTS)[number];

export function isVideoPurpose(purpose: MediaPurpose): boolean {
  return purpose === 'listing_video';
}

/** Codes the media endpoints and webhooks return, and the reasons media can fail. */
export const MediaErrorCode = {
  NotFound: 'media.not_found',
  /** `complete` was called but no file was uploaded (or it was larger than allowed). */
  UploadMissing: 'media.upload_missing',
  /** The media is not waiting for an upload (already completed, failed or deleted). */
  NotPending: 'media.not_pending',
  /** Too many uploads waiting to be completed; finish or delete some first. */
  TooManyPending: 'media.too_many_pending',
  /** Video uploads are not configured on this server (no Mux credentials). */
  VideoUnavailable: 'media.video_unavailable',
  /** The media is used by a listing and cannot be deleted. */
  InUse: 'media.in_use',
  /** Failure reasons (`media.failureReason`). */
  UnsupportedType: 'media.unsupported_type',
  ProcessingFailed: 'media.processing_failed',
  UploadExpired: 'media.upload_expired',
  VideoDurationOutOfRange: 'media.video_duration_out_of_range',
  VideoFailed: 'media.video_failed',
} as const;
export type MediaErrorCode = (typeof MediaErrorCode)[keyof typeof MediaErrorCode];

export const mediaPurposeSchema = z
  .enum(MEDIA_PURPOSES, { error: ValidationMessage.EnumInvalid })
  .meta({ id: 'MediaPurpose' });
export const mediaStatusSchema = z.enum(MEDIA_STATUSES).meta({ id: 'MediaStatus' });

/**
 * The part of an uploaded video that becomes the listing video: 5–10 seconds, within the first
 * MAX_SOURCE_VIDEO_SECONDS. The server asks Mux for a clip of this window and drops the rest.
 */
export const videoClipSchema = z
  .strictObject(
    {
      /** Seconds from the start of the uploaded video. */
      startSeconds: z
        .number({ error: ValidationMessage.MediaClipInvalid })
        .min(0, { error: ValidationMessage.MediaClipInvalid }),
      endSeconds: z
        .number({ error: ValidationMessage.MediaClipInvalid })
        .max(MAX_SOURCE_VIDEO_SECONDS, { error: ValidationMessage.MediaClipInvalid }),
    },
    { error: ValidationMessage.MediaClipInvalid },
  )
  .refine(
    (clip) => {
      const length = clip.endSeconds - clip.startSeconds;
      return (
        length >= MIN_VIDEO_SECONDS - CLIP_LENGTH_EPSILON_SECONDS &&
        length <= MAX_VIDEO_SECONDS + CLIP_LENGTH_EPSILON_SECONDS
      );
    },
    { error: ValidationMessage.MediaClipInvalid },
  )
  .meta({ id: 'VideoClip' });
export type VideoClip = z.output<typeof videoClipSchema>;

/** POST /v1/media/uploads: ask for an upload URL. */
export const createMediaUploadSchema = z
  .strictObject({
    purpose: mediaPurposeSchema,
    /** MIME type of the file the client will send (it must send exactly this). */
    contentType: z.string({ error: ValidationMessage.MediaTypeNotAllowed }).max(100),
    /** Exact size of the file in bytes. */
    byteSize: z
      .number({ error: ValidationMessage.MediaSizeInvalid })
      .int({ error: ValidationMessage.MediaSizeInvalid })
      .min(1, { error: ValidationMessage.MediaSizeInvalid }),
    /**
     * Videos only: the 5–10 second window to keep. Leave out when the video already is 5–10 seconds
     * long and is used whole.
     */
    clip: videoClipSchema.optional(),
  })
  .superRefine((value, context) => {
    const video = isVideoPurpose(value.purpose);
    if (value.clip !== undefined && !video) {
      context.addIssue({
        code: 'custom',
        path: ['clip'],
        message: ValidationMessage.MediaClipInvalid,
      });
    }
    const types: readonly string[] = video ? VIDEO_CONTENT_TYPES : IMAGE_CONTENT_TYPES;
    if (!types.includes(value.contentType)) {
      context.addIssue({
        code: 'custom',
        path: ['contentType'],
        message: ValidationMessage.MediaTypeNotAllowed,
      });
    }
    if (value.byteSize > (video ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES)) {
      context.addIssue({
        code: 'custom',
        path: ['byteSize'],
        message: video
          ? ValidationMessage.MediaVideoTooLarge
          : ValidationMessage.MediaPhotoTooLarge,
      });
    }
  })
  .meta({ id: 'CreateMediaUploadRequest' });
export type CreateMediaUploadRequest = z.output<typeof createMediaUploadSchema>;

const imageVariantSchema = z.object({
  /** Public CDN URL of the WebP file (no EXIF/GPS metadata). */
  url: z.url(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

export const mediaSchema = z
  .object({
    id: z.uuid(),
    purpose: mediaPurposeSchema,
    status: mediaStatusSchema,
    /** Why the media failed (a `media.*` code), or null. */
    failureReason: z.string().nullable(),
    /** Set once processed (status `ready`). */
    image: z
      .object({
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        variants: z.object({
          thumb: imageVariantSchema,
          medium: imageVariantSchema,
          large: imageVariantSchema,
        }),
      })
      .nullable(),
    video: z
      .object({
        playbackId: z.string(),
        durationSeconds: z.number().nonnegative(),
        /** HLS stream for the players. */
        streamUrl: z.url(),
        thumbnailUrl: z.url(),
      })
      .nullable(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'Media' });
export type Media = z.output<typeof mediaSchema>;

/**
 * Where to send the file. `POST`: a multipart form to storage with every field of `fields` first and
 * the file last, in a field named `file` (S3 presigned POST: size and type are enforced by storage).
 * `PUT`: the raw file as the request body (Mux direct upload).
 */
export const uploadTargetSchema = z
  .discriminatedUnion('method', [
    z.object({
      method: z.literal('POST'),
      url: z.url(),
      fields: z.record(z.string(), z.string()),
      expiresAt: z.iso.datetime({ offset: true }),
    }),
    z.object({
      method: z.literal('PUT'),
      url: z.url(),
      expiresAt: z.iso.datetime({ offset: true }),
    }),
  ])
  .meta({ id: 'UploadTarget' });
export type UploadTarget = z.output<typeof uploadTargetSchema>;

export const mediaUploadSchema = z
  .object({ media: mediaSchema, upload: uploadTargetSchema })
  .meta({ id: 'MediaUpload' });
export type MediaUpload = z.output<typeof mediaUploadSchema>;
