import type { ImageModerationStatus } from '@bholtav/validation';
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditTimestamps, timestamptz, uuidV7PrimaryKey } from './columns.js';
import { mediaPurposeEnum, mediaStatusEnum } from './enums.js';
import { listings } from './listings.js';
import { users } from './users.js';

/** One processed WebP size of an image, stored in the media bucket. */
export interface StoredImageVariant {
  readonly key: string;
  readonly width: number;
  readonly height: number;
}
export interface StoredImageVariants {
  readonly thumb: StoredImageVariant;
  readonly medium: StoredImageVariant;
  readonly large: StoredImageVariant;
}

/** One label of an image check (Rekognition moderation label), for moderators. */
export interface StoredModerationLabel {
  readonly name: string;
  readonly confidence: number;
}

/** A 16-bit part of the perceptual hash (multi-index hashing), as a generated column. */
function phashPart(name: string, shift: number) {
  return integer(name).generatedAlwaysAs(
    sql.raw(`(("phash" >> ${String(shift)}) & 65535)::integer`),
  );
}

/**
 * Every uploaded file: listing photos, listing videos and avatars (brief §5: presigned uploads,
 * type/size checks, EXIF/GPS removed).
 *
 * - Images: uploaded straight to the media bucket at `storageKey` (private), then the worker checks
 *   the real file type, writes WebP sizes without metadata (`variants`, public) and deletes the
 *   original.
 * - Videos: uploaded straight to Mux; the signed Mux webhook fills `muxAssetId`, `muxPlaybackId`
 *   and `durationSeconds` (5–10 s enforced).
 * - Trimmed videos (Step 9): the seller picks a 5–10 s window (`clipStartSeconds`–`clipEndSeconds`)
 *   of a longer upload. `muxAssetId` is then the uploaded source; once it is ready the worker asks
 *   Mux for a clip asset of the window (`muxClipAssetId`), whose playback ID and duration are the
 *   ones served. The source asset is deleted once the clip is ready.
 *
 * Only `ready` media is ever shown to other users.
 */
export const media = pgTable(
  'media',
  {
    id: uuidV7PrimaryKey(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: mediaPurposeEnum('purpose').notNull(),
    status: mediaStatusEnum('status').notNull().default('pending_upload'),
    /** MIME type and size the client declared (storage enforces them for images). */
    contentType: text('content_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    /** Images: object key of the uploaded original (deleted once processed). Null for videos. */
    storageKey: text('storage_key'),
    width: integer('width'),
    height: integer('height'),
    variants: jsonb('variants').$type<StoredImageVariants>(),
    muxUploadId: text('mux_upload_id').unique('media_mux_upload_id_key'),
    muxAssetId: text('mux_asset_id').unique('media_mux_asset_id_key'),
    muxPlaybackId: text('mux_playback_id'),
    durationSeconds: doublePrecision('duration_seconds'),
    /** Trimmed videos only: the window of the uploaded video to keep (seconds, 5–10 s long). */
    clipStartSeconds: doublePrecision('clip_start_seconds'),
    clipEndSeconds: doublePrecision('clip_end_seconds'),
    /** Trimmed videos only: the Mux clip asset made from `muxAssetId` (the served video). */
    muxClipAssetId: text('mux_clip_asset_id').unique('media_mux_clip_asset_id_key'),
    /**
     * Listing photos (Step 19): 64-bit DCT perceptual hash (stored signed, `phashToSigned`), used to
     * find the same photo on another account's listing. Its four 16-bit parts are generated columns
     * with partial indexes: two hashes within Hamming distance 3 always share a part (pigeonhole);
     * at distance 4 (`duplicate_image_max_distance`) a pair whose 4 differing bits fall one per part
     * is missed — accepted, it is rare for near-identical photos.
     */
    phash: bigint('phash', { mode: 'bigint' }),
    phashPart0: phashPart('phash_part0', 48),
    phashPart1: phashPart('phash_part1', 32),
    phashPart2: phashPart('phash_part2', 16),
    phashPart3: phashPart('phash_part3', 0),
    /** Listing photos: state of the NSFW image check (null: not a checked purpose). */
    moderationStatus: text('moderation_status').$type<ImageModerationStatus>(),
    /** Highest explicit-nudity / sexual label confidence, 0–100 (moderators only). */
    nsfwConfidence: smallint('nsfw_confidence'),
    /** Top labels of the image check with their confidence (no image data; moderators only). */
    moderationLabels: jsonb('moderation_labels').$type<StoredModerationLabel[]>(),
    moderationCheckedAt: timestamptz('moderation_checked_at'),
    /** A `media.*` code when status is `failed`. */
    failureReason: text('failure_reason'),
    /** After this, an upload that never arrived is marked failed and cleaned up. */
    uploadExpiresAt: timestamptz('upload_expires_at').notNull(),
    processedAt: timestamptz('processed_at'),
    deletedAt: timestamptz('deleted_at'),
    ...auditTimestamps(),
  },
  (t) => [
    index('media_owner_id_idx').on(t.ownerId, t.status),
    // Duplicate photo candidates (Step 19): any equal 16-bit part of the perceptual hash.
    index('media_phash_part0_idx')
      .on(t.phashPart0)
      .where(sql`${t.phash} IS NOT NULL`),
    index('media_phash_part1_idx')
      .on(t.phashPart1)
      .where(sql`${t.phash} IS NOT NULL`),
    index('media_phash_part2_idx')
      .on(t.phashPart2)
      .where(sql`${t.phash} IS NOT NULL`),
    index('media_phash_part3_idx')
      .on(t.phashPart3)
      .where(sql`${t.phash} IS NOT NULL`),
    check(
      'media_moderation_status_check',
      sql`${t.moderationStatus} IN ('pending', 'checked', 'skipped', 'failed')`,
    ),
    check('media_nsfw_confidence_check', sql`${t.nsfwConfidence} BETWEEN 0 AND 100`),
    check(
      'media_moderation_labels_check',
      sql`${t.moderationLabels} IS NULL OR jsonb_typeof(${t.moderationLabels}) = 'array'`,
    ),
    index('media_pending_upload_idx')
      .on(t.uploadExpiresAt)
      .where(sql`${t.status} = 'pending_upload'`),
    check('media_byte_size_check', sql`${t.byteSize} > 0`),
    check('media_content_type_check', sql`${t.contentType} ~ '^(image|video)/[a-z0-9.+-]{1,50}$'`),
    check(
      'media_storage_key_check',
      sql`(${t.purpose} = 'listing_video') = (${t.storageKey} IS NULL)`,
    ),
    check(
      'media_ready_check',
      sql`${t.status} <> 'ready' OR (CASE WHEN ${t.purpose} = 'listing_video'
        THEN ${t.muxPlaybackId} IS NOT NULL AND ${t.durationSeconds} IS NOT NULL
        ELSE ${t.variants} IS NOT NULL AND ${t.width} > 0 AND ${t.height} > 0 END)`,
    ),
    check(
      'media_failure_reason_check',
      sql`(${t.status} = 'failed') = (${t.failureReason} IS NOT NULL)
        AND (${t.failureReason} IS NULL OR ${t.failureReason} ~ '^media\\.[a-z_]{1,60}$')`,
    ),
    check('media_deleted_check', sql`(${t.status} = 'deleted') = (${t.deletedAt} IS NOT NULL)`),
    // Both clip bounds or neither, listing videos only, 5–10 s long (1 ms rounding slack, as in
    // videoClipSchema of @bholtav/validation).
    check(
      'media_clip_check',
      sql`(${t.clipStartSeconds} IS NULL) = (${t.clipEndSeconds} IS NULL)
        AND (${t.clipStartSeconds} IS NULL OR (${t.purpose} = 'listing_video'
          AND ${t.clipStartSeconds} >= 0
          AND ${t.clipEndSeconds} - ${t.clipStartSeconds} BETWEEN 4.999 AND 10.001))`,
    ),
    // A clip asset only for a trimmed video, and a ready trimmed video is served from its clip.
    check(
      'media_clip_asset_check',
      sql`(${t.muxClipAssetId} IS NULL OR ${t.clipStartSeconds} IS NOT NULL)
        AND (${t.status} <> 'ready' OR ${t.clipStartSeconds} IS NULL OR ${t.muxClipAssetId} IS NOT NULL)`,
    ),
  ],
);

export type Media = typeof media.$inferSelect;
export type NewMedia = typeof media.$inferInsert;

/**
 * The photos and video of a listing, in display order (photos first, then the video).
 * (listing_id, position) is unique and DEFERRABLE (migration 0007) so photos can be reordered in
 * one transaction.
 */
export const listingMedia = pgTable(
  'listing_media',
  {
    listingId: uuid('listing_id')
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
    mediaId: uuid('media_id')
      .notNull()
      .unique('listing_media_media_id_key')
      .references(() => media.id, { onDelete: 'restrict' }),
    position: integer('position').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'listing_media_pkey', columns: [t.listingId, t.mediaId] }),
    check('listing_media_position_check', sql`${t.position} BETWEEN 0 AND 99`),
  ],
);

export type ListingMedia = typeof listingMedia.$inferSelect;

/**
 * Webhook deliveries already handled, per provider (brief §5: idempotent webhook handling).
 * A delivery is recorded in the same transaction as its effect, so a retry is skipped.
 */
export const webhookEvents = pgTable(
  'webhook_events',
  {
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    receivedAt: timestamptz('received_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'webhook_events_pkey', columns: [t.provider, t.eventId] }),
    index('webhook_events_received_at_idx').on(t.receivedAt),
    check('webhook_events_provider_check', sql`${t.provider} IN ('mux', 'razorpay')`),
    check('webhook_events_event_id_check', sql`char_length(${t.eventId}) BETWEEN 1 AND 200`),
    check('webhook_events_event_type_check', sql`char_length(${t.eventType}) BETWEEN 1 AND 200`),
  ],
);
