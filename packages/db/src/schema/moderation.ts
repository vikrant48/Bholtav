import type {
  BannedTermCategory,
  BannedTermSeverity,
  ModerationCaseKind,
  ModerationCaseStatus,
  ModerationReason,
  ModerationResolution,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from '@bholtav/validation';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditTimestamps, timestamptz, uuidV7PrimaryKey } from './columns.js';
import { listings } from './listings.js';
import { users } from './users.js';

/*
 * Moderation + anti-fraud (Step 19, brief §2 "report/block users"). Migration 0018_moderation.
 *
 * - `moderation_settings`: the one row of configurable moderation numbers (new-account limits,
 *   report threshold, price and image thresholds). Services read it (cached ≤ 60 s); the admin
 *   panel edits it (Step 20).
 * - `banned_terms`: prohibited words and phrases (seeded insert-only from src/banned-terms-data.ts
 *   with `pnpm db:seed-moderation`; edited by admins from Step 20), matched on the normalized text (`normalizeForModeration`).
 * - `reports`: a user's report about a listing or another user.
 * - `moderation_cases`: the moderator queue (one open case per kind and listing / user).
 * - `user_blocks`: who blocked whom (works both ways for contact).
 *
 * Matched terms, detection scores and reasons with details are for moderators only.
 */

/** Longest moderator note, suspension or hidden-review reason (MAX_MODERATION_NOTE_LENGTH). */
export const MODERATION_NOTE_MAX_LENGTH = 2000;
/** Longest report description (MAX_REPORT_DESCRIPTION_LENGTH in @bholtav/validation). */
const REPORT_DESCRIPTION_MAX_LENGTH = 1000;
/** Longest banned term (MAX_BANNED_TERM_LENGTH in @bholtav/validation). */
const BANNED_TERM_MAX_LENGTH = 100;

function quoted(values: readonly string[]) {
  return sql.raw(values.map((value) => `'${value}'`).join(', '));
}

/** `REPORT_REASONS` (the check constraint lists the same values). */
export const REPORT_REASON_VALUES = [
  'scam',
  'prohibited_item',
  'offensive',
  'wrong_category',
  'duplicate',
  'already_sold',
  'fake_profile',
  'harassment',
  'other',
] as const satisfies readonly ReportReason[];

/** `BANNED_TERM_CATEGORIES` (the check constraint lists the same values). */
export const BANNED_TERM_CATEGORY_VALUES = [
  'drugs',
  'weapons',
  'adult',
  'counterfeit',
  'wildlife',
  'documents',
  'financial_scam',
  'hate',
  'other',
] as const satisfies readonly BannedTermCategory[];

/**
 * The configurable moderation numbers (`ModerationSettings` in @bholtav/validation): one row
 * (`id = 1`), inserted by the migration with the defaults.
 */
export const moderationSettings = pgTable(
  'moderation_settings',
  {
    id: smallint('id').primaryKey().default(1),
    /** Accounts younger than this many days get the new-account limits (0: none). */
    newAccountDays: smallint('new_account_days').notNull().default(7),
    newAccountMaxListingsPerDay: smallint('new_account_max_listings_per_day').notNull().default(5),
    newAccountMaxActiveListings: smallint('new_account_max_active_listings').notNull().default(10),
    /** A new account's listing goes to review once this many were published in the last 24 h. */
    newAccountBurstReviewAfter: smallint('new_account_burst_review_after').notNull().default(2),
    newAccountMaxConversationsPerDay: smallint('new_account_max_conversations_per_day')
      .notNull()
      .default(10),
    newAccountMaxNegotiationsPerDay: smallint('new_account_max_negotiations_per_day')
      .notNull()
      .default(10),
    /** Distinct accounts with open reports that hide an active listing. */
    reportAutoHideThreshold: smallint('report_auto_hide_threshold').notNull().default(3),
    /** Review when the asking price is below this share (basis points) of the market median. */
    priceBelowMarketRatioBps: smallint('price_below_market_ratio_bps').notNull().default(3500),
    priceMarketMinSamples: smallint('price_market_min_samples').notNull().default(10),
    /** Explicit-content confidence (0–100) that rejects automatically. */
    nsfwRejectConfidence: smallint('nsfw_reject_confidence').notNull().default(90),
    /** Explicit-content confidence (0–100) that sends to a moderator. */
    nsfwReviewConfidence: smallint('nsfw_review_confidence').notNull().default(60),
    /** Largest Hamming distance between perceptual hashes that counts as the same photo. */
    duplicateImageMaxDistance: smallint('duplicate_image_max_distance').notNull().default(4),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('moderation_settings_single_row_check', sql`${t.id} = 1`),
    check('moderation_settings_new_account_days_check', sql`${t.newAccountDays} BETWEEN 0 AND 90`),
    check(
      'moderation_settings_new_account_limits_check',
      sql`${t.newAccountMaxListingsPerDay} BETWEEN 1 AND 1000
        AND ${t.newAccountMaxActiveListings} BETWEEN 1 AND 10000
        AND ${t.newAccountBurstReviewAfter} BETWEEN 0 AND 1000
        AND ${t.newAccountMaxConversationsPerDay} BETWEEN 1 AND 10000
        AND ${t.newAccountMaxNegotiationsPerDay} BETWEEN 1 AND 10000`,
    ),
    check(
      'moderation_settings_report_auto_hide_threshold_check',
      sql`${t.reportAutoHideThreshold} BETWEEN 1 AND 1000`,
    ),
    check(
      'moderation_settings_price_check',
      sql`${t.priceBelowMarketRatioBps} BETWEEN 0 AND 10000
        AND ${t.priceMarketMinSamples} BETWEEN 1 AND 10000`,
    ),
    check(
      'moderation_settings_nsfw_check',
      sql`${t.nsfwRejectConfidence} BETWEEN 1 AND 100 AND ${t.nsfwReviewConfidence} BETWEEN 1 AND 100
        AND ${t.nsfwReviewConfidence} <= ${t.nsfwRejectConfidence}`,
    ),
    check(
      'moderation_settings_duplicate_image_max_distance_check',
      sql`${t.duplicateImageMaxDistance} BETWEEN 0 AND 32`,
    ),
  ],
);

export type ModerationSettingsRow = typeof moderationSettings.$inferSelect;

/**
 * Prohibited words and phrases. `normalized` is `normalizeForModeration(term)` (unique): the worker
 * matches it on whole tokens of the normalized listing text. Inactive terms are kept (history) but
 * not matched.
 */
export const bannedTerms = pgTable(
  'banned_terms',
  {
    id: uuidV7PrimaryKey(),
    term: text('term').notNull(),
    normalized: text('normalized').notNull().unique('banned_terms_normalized_key'),
    severity: text('severity').$type<BannedTermSeverity>().notNull(),
    category: text('category').$type<BannedTermCategory>().notNull(),
    active: boolean('active').notNull().default(true),
    ...auditTimestamps(),
  },
  (t) => [
    check(
      'banned_terms_term_check',
      sql`char_length(${t.term}) BETWEEN 1 AND ${sql.raw(String(BANNED_TERM_MAX_LENGTH))}
        AND char_length(${t.normalized}) BETWEEN 1 AND ${sql.raw(String(BANNED_TERM_MAX_LENGTH))}`,
    ),
    check('banned_terms_severity_check', sql`${t.severity} IN ('block', 'review')`),
    check(
      'banned_terms_category_check',
      sql`${t.category} IN (${quoted(BANNED_TERM_CATEGORY_VALUES)})`,
    ),
  ],
);

export type BannedTermRow = typeof bannedTerms.$inferSelect;
export type NewBannedTermRow = typeof bannedTerms.$inferInsert;

/**
 * The moderator queue. One OPEN case per kind and listing (listing cases) or per kind and user
 * (user report cases); new reasons and reports are attached to it. `reasons` is an array of
 * `{ code, detail? }` (`ModerationReason`): details are for moderators only.
 */
export const moderationCases = pgTable(
  'moderation_cases',
  {
    id: uuidV7PrimaryKey(),
    kind: text('kind').$type<ModerationCaseKind>().notNull(),
    /** Listing cases (`listing_review`, `listing_reports`). */
    listingId: uuid('listing_id').references(() => listings.id, { onDelete: 'cascade' }),
    /** User report cases (`user_reports`): the reported user. */
    userId: uuid('user_id').references(() => users.id),
    status: text('status').$type<ModerationCaseStatus>().notNull().default('open'),
    reasons: jsonb('reasons').$type<ModerationReason[]>().notNull().default([]),
    openedAt: timestamptz('opened_at').notNull().defaultNow(),
    resolvedAt: timestamptz('resolved_at'),
    /** The moderator who resolved it (null: resolved by the system). */
    resolvedBy: uuid('resolved_by').references(() => users.id),
    resolution: text('resolution').$type<ModerationResolution>(),
    /** Internal moderator note. */
    note: text('note'),
  },
  (t) => [
    uniqueIndex('moderation_cases_open_listing_key')
      .on(t.kind, t.listingId)
      .where(sql`${t.status} = 'open' AND ${t.listingId} IS NOT NULL`),
    uniqueIndex('moderation_cases_open_user_key')
      .on(t.kind, t.userId)
      .where(sql`${t.status} = 'open' AND ${t.userId} IS NOT NULL`),
    // The queue: oldest open cases first, keyset paging on (opened_at, id).
    index('moderation_cases_status_opened_at_idx').on(t.status, t.openedAt, t.id),
    check(
      'moderation_cases_kind_check',
      sql`${t.kind} IN ('listing_review', 'listing_reports', 'user_reports')`,
    ),
    check(
      'moderation_cases_target_check',
      sql`CASE WHEN ${t.kind} = 'user_reports'
        THEN ${t.userId} IS NOT NULL AND ${t.listingId} IS NULL
        ELSE ${t.listingId} IS NOT NULL AND ${t.userId} IS NULL END`,
    ),
    check('moderation_cases_status_check', sql`${t.status} IN ('open', 'resolved')`),
    check(
      'moderation_cases_resolution_check',
      sql`(${t.status} = 'resolved') = (${t.resolvedAt} IS NOT NULL)
        AND (${t.status} = 'resolved') = (${t.resolution} IS NOT NULL)
        AND (${t.resolvedBy} IS NULL OR ${t.status} = 'resolved')
        AND (${t.resolution} IS NULL OR ${t.resolution} IN
          ('approved', 'rejected', 'removed', 'dismissed', 'upheld', 'suspended', 'banned'))`,
    ),
    check('moderation_cases_reasons_check', sql`jsonb_typeof(${t.reasons}) = 'array'`),
    check(
      'moderation_cases_note_check',
      sql`char_length(${t.note}) BETWEEN 1 AND ${sql.raw(String(MODERATION_NOTE_MAX_LENGTH))}`,
    ),
  ],
);

export type ModerationCaseRow = typeof moderationCases.$inferSelect;
export type NewModerationCaseRow = typeof moderationCases.$inferInsert;

/**
 * A user's report about a listing (`reported_user_id` = its seller) or a user. One OPEN report per
 * reporter and target (partial unique indexes); a resolved report can be followed by a new one.
 * The reporter is never shown to the reported user.
 */
export const reports = pgTable(
  'reports',
  {
    id: uuidV7PrimaryKey(),
    reporterId: uuid('reporter_id')
      .notNull()
      .references(() => users.id),
    targetType: text('target_type').$type<ReportTargetType>().notNull(),
    listingId: uuid('listing_id').references(() => listings.id, { onDelete: 'cascade' }),
    reportedUserId: uuid('reported_user_id')
      .notNull()
      .references(() => users.id),
    reason: text('reason').$type<ReportReason>().notNull(),
    /** Optional details (moderators only; contact details are allowed here). */
    description: text('description'),
    status: text('status').$type<ReportStatus>().notNull().default('open'),
    caseId: uuid('case_id').references((): AnyPgColumn => moderationCases.id),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    resolvedAt: timestamptz('resolved_at'),
  },
  (t) => [
    uniqueIndex('reports_open_listing_key')
      .on(t.reporterId, t.listingId)
      .where(sql`${t.targetType} = 'listing' AND ${t.status} = 'open'`),
    uniqueIndex('reports_open_user_key')
      .on(t.reporterId, t.reportedUserId)
      .where(sql`${t.targetType} = 'user' AND ${t.status} = 'open'`),
    // Distinct open reporters of a listing (auto-hide threshold).
    index('reports_listing_status_idx').on(t.listingId, t.status),
    // Upheld reports against a user in the last 180 days (Trust Score).
    index('reports_reported_user_status_idx').on(t.reportedUserId, t.status, t.resolvedAt),
    // The reports of a case.
    index('reports_case_id_idx').on(t.caseId),
    // The admin panel's reports list (Step 20): by status, newest first, keyset on (created_at, id).
    index('reports_status_created_at_idx').on(t.status, t.createdAt.desc(), t.id.desc()),
    check('reports_target_type_check', sql`${t.targetType} IN ('listing', 'user')`),
    check(
      'reports_target_check',
      sql`(${t.targetType} = 'listing') = (${t.listingId} IS NOT NULL)`,
    ),
    check('reports_reason_check', sql`${t.reason} IN (${quoted(REPORT_REASON_VALUES)})`),
    check(
      'reports_description_check',
      sql`char_length(${t.description}) BETWEEN 1 AND ${sql.raw(String(REPORT_DESCRIPTION_MAX_LENGTH))}`,
    ),
    check('reports_status_check', sql`${t.status} IN ('open', 'upheld', 'dismissed')`),
    check('reports_resolved_check', sql`(${t.status} = 'open') = (${t.resolvedAt} IS NULL)`),
    check('reports_not_self_check', sql`${t.reporterId} <> ${t.reportedUserId}`),
  ],
);

export type ReportRow = typeof reports.$inferSelect;
export type NewReportRow = typeof reports.$inferInsert;

/**
 * Who blocked whom. A block works both ways for contact (chat, offers, orders) and hides the
 * blocked user's listings from the blocker's search and feeds. Deleted with either user.
 */
export const userBlocks = pgTable(
  'user_blocks',
  {
    blockerId: uuid('blocker_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    blockedId: uuid('blocked_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'user_blocks_pkey', columns: [t.blockerId, t.blockedId] }),
    // Who blocked a user (the other direction of the block set).
    index('user_blocks_blocked_id_idx').on(t.blockedId),
    // A user's blocked list: newest first.
    index('user_blocks_blocker_created_at_idx').on(t.blockerId, t.createdAt.desc()),
    check('user_blocks_not_self_check', sql`${t.blockerId} <> ${t.blockedId}`),
  ],
);

export type UserBlockRow = typeof userBlocks.$inferSelect;
