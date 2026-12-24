import { z } from 'zod';
import { accountStatusSchema, listingStatusSchema } from './enums.js';
import { ValidationMessage } from './messages.js';
import {
  IMAGE_MODERATION_STATUSES,
  moderationReasonSchema,
  SELLER_MODERATION_REASONS,
} from './moderation.js';
import { cursorPageSchema, paginationQuerySchema } from './pagination.js';
import { REPORT_REASONS, REPORT_STATUSES } from './reports.js';
import { trustSummarySchema } from './trust.js';

/*
 * The moderator queue (Step 19; the admin UI comes in Step 20). Endpoints under /v1/admin need the
 * `moderator` or `admin` role, and every action writes an audit log entry.
 *
 * Moderators see the internal reasons (matched terms, detection scores, duplicate listings) and
 * the reports. Even moderators never get the hidden minimum price, the exact location or phone
 * numbers through these views.
 */

const timestampSchema = z.iso.datetime({ offset: true });
const DAY_MS = 86_400_000;

/** Kinds of moderation cases. */
export const MODERATION_CASE_KINDS = ['listing_review', 'listing_reports', 'user_reports'] as const;
export type ModerationCaseKind = (typeof MODERATION_CASE_KINDS)[number];

export const MODERATION_CASE_STATUSES = ['open', 'resolved'] as const;
export type ModerationCaseStatus = (typeof MODERATION_CASE_STATUSES)[number];

/** How a case was resolved (`moderation_cases.resolution`). */
export const MODERATION_RESOLUTIONS = [
  'approved',
  'rejected',
  'removed',
  'dismissed',
  'upheld',
  'suspended',
  /** The reported user was banned by an admin (Step 20). */
  'banned',
] as const;
export type ModerationResolution = (typeof MODERATION_RESOLUTIONS)[number];

/** What a moderator can do with a case. */
export const MODERATION_ACTIONS = ['approve', 'reject', 'remove', 'dismiss', 'uphold'] as const;
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

/** The resolution each action records. */
export const MODERATION_ACTION_RESOLUTION: Readonly<
  Record<ModerationAction, ModerationResolution>
> = {
  approve: 'approved',
  reject: 'rejected',
  remove: 'removed',
  dismiss: 'dismissed',
  uphold: 'upheld',
};

/** Longest moderator note, suspension reason or hidden-review reason. */
export const MAX_MODERATION_NOTE_LENGTH = 2000;

const noteSchema = z
  .string({ error: ValidationMessage.ModerationNoteInvalid })
  .trim()
  .min(1, { error: ValidationMessage.ModerationNoteInvalid })
  .max(MAX_MODERATION_NOTE_LENGTH, { error: ValidationMessage.ModerationNoteInvalid });

/** A user as moderators see them (no phone number or email). */
export const moderatorUserSchema = z
  .object({
    id: z.uuid(),
    displayName: z.string().nullable(),
    avatarUrl: z.url().nullable(),
    status: accountStatusSchema,
    createdAt: timestampSchema,
    /** Null: no Trust Score computed yet. */
    trust: trustSummarySchema.nullable(),
    /** Upheld reports in the last 180 days. */
    upheldReports: z.number().int().nonnegative(),
  })
  .meta({ id: 'ModeratorUser' });
export type ModeratorUser = z.output<typeof moderatorUserSchema>;

/** A listing photo with its image check results. */
export const moderatorPhotoSchema = z
  .object({
    id: z.uuid(),
    url: z.url().nullable(),
    moderationStatus: z.enum(IMAGE_MODERATION_STATUSES).nullable(),
    /** Explicit-content confidence 0–100 (null: not checked). */
    nsfwConfidence: z.number().int().min(0).max(100).nullable(),
    /** Top labels of the image check (name + confidence). */
    labels: z.array(z.object({ name: z.string(), confidence: z.number() })),
  })
  .meta({ id: 'ModeratorPhoto' });
export type ModeratorPhoto = z.output<typeof moderatorPhotoSchema>;

/** A listing as moderators see it (never the hidden minimum price or exact location). */
export const moderatorListingSchema = z
  .object({
    id: z.uuid(),
    status: listingStatusSchema,
    categoryId: z.uuid().nullable(),
    title: z.string().nullable(),
    description: z.string().nullable(),
    details: z.record(
      z.string(),
      z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]),
    ),
    pricePaise: z.number().int().nullable(),
    locality: z.string().nullable(),
    photos: z.array(moderatorPhotoSchema),
    /** The reason the seller sees, while rejected or removed. */
    rejectionReason: z.string().nullable(),
    submittedAt: timestampSchema.nullable(),
    publishedAt: timestampSchema.nullable(),
    seller: moderatorUserSchema,
  })
  .meta({ id: 'ModeratorListing' });
export type ModeratorListing = z.output<typeof moderatorListingSchema>;

/** A report as moderators see it. */
export const moderatorReportSchema = z
  .object({
    id: z.uuid(),
    reporterId: z.uuid(),
    reason: z.enum(REPORT_REASONS),
    description: z.string().nullable(),
    status: z.enum(REPORT_STATUSES),
    createdAt: timestampSchema,
  })
  .meta({ id: 'ModeratorReport' });
export type ModeratorReport = z.output<typeof moderatorReportSchema>;

/** One row of the moderator queue. */
export const moderationCaseSummarySchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(MODERATION_CASE_KINDS),
    status: z.enum(MODERATION_CASE_STATUSES),
    listingId: z.uuid().nullable(),
    userId: z.uuid().nullable(),
    reasons: z.array(moderationReasonSchema),
    /** Open reports attached to the case. */
    openReports: z.number().int().nonnegative(),
    openedAt: timestampSchema,
    resolvedAt: timestampSchema.nullable(),
    resolution: z.enum(MODERATION_RESOLUTIONS).nullable(),
  })
  .meta({ id: 'ModerationCaseSummary' });
export type ModerationCaseSummary = z.output<typeof moderationCaseSummarySchema>;

/** GET /v1/admin/moderation/cases/{id}. */
export const moderationCaseSchema = moderationCaseSummarySchema
  .extend({
    /** Listing cases: the listing. */
    listing: moderatorListingSchema.nullable(),
    /** User report cases: the reported user. */
    user: moderatorUserSchema.nullable(),
    reports: z.array(moderatorReportSchema),
    resolvedBy: z.uuid().nullable(),
    note: z.string().nullable(),
  })
  .meta({ id: 'ModerationCase' });
export type ModerationCase = z.output<typeof moderationCaseSchema>;

/** GET /v1/admin/moderation/cases query: open cases (oldest first) by default. */
export const casesQuerySchema = paginationQuerySchema.extend({
  status: z
    .enum(MODERATION_CASE_STATUSES, { error: ValidationMessage.EnumInvalid })
    .default('open'),
  kind: z.enum(MODERATION_CASE_KINDS, { error: ValidationMessage.EnumInvalid }).optional(),
});
export type CasesQuery = z.output<typeof casesQuerySchema>;

export const casesPageSchema = cursorPageSchema(moderationCaseSummarySchema).meta({
  id: 'ModerationCasesPage',
});
export type CasesPage = z.output<typeof casesPageSchema>;

/**
 * POST /v1/admin/moderation/cases/{id}/resolve. `reject` and `remove` need the reason the seller
 * sees (`sellerReason`, a category-level code); `note` is internal.
 */
export const resolveCaseSchema = z
  .strictObject(
    {
      action: z.enum(MODERATION_ACTIONS, { error: ValidationMessage.EnumInvalid }),
      sellerReason: z
        .enum(SELLER_MODERATION_REASONS, { error: ValidationMessage.EnumInvalid })
        .optional(),
      note: noteSchema.optional(),
    },
    { error: ValidationMessage.Invalid },
  )
  .refine(
    (value) =>
      (value.action !== 'reject' && value.action !== 'remove') || value.sellerReason !== undefined,
    { path: ['sellerReason'], error: ValidationMessage.ModerationSellerReasonRequired },
  )
  .meta({ id: 'ResolveCaseRequest' });
export type ResolveCaseRequest = z.output<typeof resolveCaseSchema>;

/** A suspension lasts at most this many days (Step 20, user decision). */
export const MAX_SUSPENSION_DAYS = 365;

/** Whether a suspension end is valid: after `now` and at most MAX_SUSPENSION_DAYS ahead. */
export function isValidSuspensionEnd(until: Date, now: Date): boolean {
  const ms = until.getTime() - now.getTime();
  return Number.isFinite(ms) && ms > 0 && ms <= MAX_SUSPENSION_DAYS * DAY_MS;
}

/**
 * POST /v1/admin/users/{id}/suspend. `until` (Step 20): the suspension ends then (lifted by the
 * worker); without it the suspension lasts until a moderator lifts it. The server checks `until`
 * again against the database clock.
 */
export const suspendUserSchema = z
  .strictObject(
    {
      reason: noteSchema,
      until: z.iso
        .datetime({ offset: true, error: ValidationMessage.SuspensionUntilInvalid })
        .refine((value) => isValidSuspensionEnd(new Date(value), new Date()), {
          error: ValidationMessage.SuspensionUntilInvalid,
        })
        .optional(),
    },
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'SuspendUserRequest' });
export type SuspendUserRequest = z.output<typeof suspendUserSchema>;

/** POST /v1/admin/reviews/{id}/hide. */
export const hideReviewSchema = z
  .strictObject({ reason: noteSchema }, { error: ValidationMessage.Invalid })
  .meta({ id: 'HideReviewRequest' });
export type HideReviewRequest = z.output<typeof hideReviewSchema>;
