import { Inject, Injectable } from '@nestjs/common';
import { type Database, sql, type Tx } from '@bholtav/db';
import {
  type ImageModerationStatus,
  type ModerationCaseKind,
  type ModerationReason,
  type ModerationResolution,
  phashParts,
} from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';

/** A photo of the listing under review, with its image checks. */
export interface ReviewPhoto {
  readonly id: string;
  /** Null for photos processed before Step 19 (treated as not checked). */
  readonly moderationStatus: ImageModerationStatus | null;
  readonly nsfwConfidence: number | null;
  /** Unsigned 64-bit perceptual hash, or null. */
  readonly phash: bigint | null;
}

/** A photo of another account's listing that shares a 16-bit part of the hash. */
export interface DuplicateCandidate {
  readonly otherListingId: string;
  readonly phash: bigint;
}

/** The seller facts of the new-account burst check. */
export interface SellerActivity {
  readonly accountCreatedAt: Date;
  /** The seller's OTHER listings sent to review since `since`. */
  readonly otherSubmissions: number;
}

/** What a seller alert about a listing needs. */
export type ListingAlertContext = {
  readonly sellerId: string;
  readonly title: string;
  readonly status: string;
  readonly rejectionReason: string | null;
};

/** Candidates read per photo (near-identical photos are rare; a stock photo hits the cap). */
const MAX_DUPLICATE_CANDIDATES = 200;

function toBigint(value: string | null): bigint | null {
  return value === null ? null : BigInt(value);
}

/**
 * Database reads and writes of automatic moderation (Step 19): the signals of a listing review and
 * the moderator cases. Reads go to the primary (jobs run right after the commits that queue them).
 */
@Injectable()
export class ModerationRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  // ── Review signals ─────────────────────────────────────────────────────

  /** The listing's photos in display order. */
  async photos(listingId: string): Promise<ReviewPhoto[]> {
    const result = await this.database.primary.execute<{
      id: string;
      moderationStatus: ImageModerationStatus | null;
      nsfwConfidence: number | null;
      phash: string | null;
    }>(sql`
      SELECT m.id, m.moderation_status AS "moderationStatus", m.nsfw_confidence AS "nsfwConfidence",
        m.phash::text AS phash
      FROM listing_media lm
      JOIN media m ON m.id = lm.media_id
      WHERE lm.listing_id = ${listingId}::uuid AND m.purpose = 'listing_photo'
      ORDER BY lm.position`);
    return result.rows.map((row) => ({ ...row, phash: toBigint(row.phash) }));
  }

  /**
   * Photos of OTHER accounts' listings (any status but draft) whose hash shares at least one
   * 16-bit part with `phash` (multi-index hashing over the four partial indexes). The caller checks
   * the exact Hamming distance.
   */
  async duplicateCandidates(sellerId: string, phash: bigint): Promise<DuplicateCandidate[]> {
    const [p0, p1, p2, p3] = phashParts(phash);
    const result = await this.database.primary.execute<{
      otherListingId: string;
      phash: string;
    }>(sql`
      SELECT DISTINCT lm.listing_id AS "otherListingId", m.phash::text AS phash
      FROM media m
      JOIN listing_media lm ON lm.media_id = m.id
      JOIN listings l ON l.id = lm.listing_id
      WHERE m.phash IS NOT NULL
        AND (m.phash_part0 = ${p0} OR m.phash_part1 = ${p1}
          OR m.phash_part2 = ${p2} OR m.phash_part3 = ${p3})
        AND m.purpose = 'listing_photo'
        AND m.owner_id <> ${sellerId}::uuid
        AND l.seller_id <> ${sellerId}::uuid
        AND l.status <> 'draft'
      LIMIT ${MAX_DUPLICATE_CANDIDATES}`);
    return result.rows.map((row) => ({
      otherListingId: row.otherListingId,
      phash: BigInt(row.phash),
    }));
  }

  /** The seller's account age and their other listings sent to review since `since`. */
  async sellerActivity(
    sellerId: string,
    listingId: string,
    since: Date,
  ): Promise<SellerActivity | undefined> {
    const result = await this.database.primary.execute<{
      accountCreatedAt: Date | string;
      otherSubmissions: number | string;
    }>(sql`
      SELECT u.created_at AS "accountCreatedAt",
        (SELECT count(*) FROM listings l
          WHERE l.seller_id = u.id AND l.id <> ${listingId}::uuid
            AND l.submitted_at >= ${since.toISOString()}::timestamptz) AS "otherSubmissions"
      FROM users u
      WHERE u.id = ${sellerId}::uuid`);
    const row = result.rows[0];
    if (row === undefined) return undefined;
    return {
      accountCreatedAt: new Date(row.accountCreatedAt),
      otherSubmissions: Number(row.otherSubmissions),
    };
  }

  // ── Cases ──────────────────────────────────────────────────────────────

  /** Whether the listing has an open moderator case (review or reports): a moderator decides. */
  async hasOpenListingCase(db: Tx | Database['primary'], listingId: string): Promise<boolean> {
    const result = await db.execute<{ open: boolean }>(sql`
      SELECT EXISTS (
        SELECT 1 FROM moderation_cases
        WHERE listing_id = ${listingId}::uuid AND status = 'open'
      ) AS open`);
    return result.rows[0]?.open === true;
  }

  /**
   * The reasons a moderator already approved for this listing (its latest `listing_review` case
   * resolved `approved`): re-moderation of an edit does not send the same findings back.
   */
  async approvedReasons(listingId: string): Promise<ModerationReason[]> {
    const result = await this.database.primary.execute<{ reasons: ModerationReason[] }>(sql`
      SELECT reasons FROM moderation_cases
      WHERE listing_id = ${listingId}::uuid AND kind = 'listing_review'
        AND status = 'resolved' AND resolution = 'approved'
      ORDER BY resolved_at DESC
      LIMIT 1`);
    return result.rows[0]?.reasons ?? [];
  }

  /**
   * Opens the listing's case of `kind`, or adds the reasons to the open one (each reason once).
   * `created` is false when the case was already open.
   */
  async openListingCase(
    tx: Tx,
    kind: Exclude<ModerationCaseKind, 'user_reports'>,
    listingId: string,
    reasons: readonly ModerationReason[],
  ): Promise<{ readonly id: string; readonly created: boolean }> {
    const result = await tx.execute<{ id: string; created: boolean }>(sql`
      INSERT INTO moderation_cases (kind, listing_id, reasons)
      VALUES (${kind}, ${listingId}::uuid, ${JSON.stringify(reasons)}::jsonb)
      ON CONFLICT (kind, listing_id) WHERE status = 'open' AND listing_id IS NOT NULL
      DO UPDATE SET reasons = (
        SELECT coalesce(jsonb_agg(DISTINCT reason), '[]'::jsonb)
        FROM jsonb_array_elements(moderation_cases.reasons || EXCLUDED.reasons) AS reason
      )
      RETURNING id, (xmax = 0) AS created`);
    const row = result.rows[0];
    if (row === undefined) throw new Error(`No moderation case for listing ${listingId}`);
    return row;
  }

  /**
   * Records a decision the system made on its own (an automatic rejection) as a resolved case, so
   * moderators can see why (history only; never shown to the seller).
   */
  async insertResolvedCase(
    tx: Tx,
    listingId: string,
    reasons: readonly ModerationReason[],
    resolution: ModerationResolution,
  ): Promise<string> {
    const result = await tx.execute<{ id: string }>(sql`
      INSERT INTO moderation_cases (kind, listing_id, reasons, status, resolved_at, resolution)
      VALUES ('listing_review', ${listingId}::uuid, ${JSON.stringify(reasons)}::jsonb,
        'resolved', now(), ${resolution})
      RETURNING id`);
    const row = result.rows[0];
    if (row === undefined) throw new Error(`No moderation case for listing ${listingId}`);
    return row.id;
  }

  // ── Alerts ─────────────────────────────────────────────────────────────

  /** The seller, title and current moderation state of a listing (undefined: gone). */
  async listingAlertContext(listingId: string): Promise<ListingAlertContext | undefined> {
    const result = await this.database.primary.execute<ListingAlertContext>(sql`
      SELECT seller_id AS "sellerId", coalesce(title, '') AS title, status::text AS status,
        rejection_reason AS "rejectionReason"
      FROM listings
      WHERE id = ${listingId}::uuid`);
    return result.rows[0];
  }
}
