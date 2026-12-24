import { z } from 'zod';
import { ValidationMessage } from './messages.js';

/*
 * Reports (Step 19, brief §2 "report/block users"): any signed-in user can report a listing or a
 * user. A report opens (or joins) a moderation case. When `report_auto_hide_threshold` (3)
 * different accounts have open reports on the same ACTIVE listing, it is hidden (back to
 * `pending_review`) until a moderator decides; reserved listings and listings with an open order
 * are only queued, never hidden mid-deal. Upheld reports lower the reported user's Trust Score.
 *
 * The reporter is never told what happened to the reported user, and the reported user is never
 * told who reported them.
 */

/** What can be reported. */
export const REPORT_TARGET_TYPES = ['listing', 'user'] as const;
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

/** Every report reason (`reports.reason`). */
export const REPORT_REASONS = [
  'scam',
  'prohibited_item',
  'offensive',
  'wrong_category',
  'duplicate',
  'already_sold',
  'fake_profile',
  'harassment',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** Reasons offered when reporting a listing (in display order). */
export const LISTING_REPORT_REASONS = [
  'scam',
  'prohibited_item',
  'offensive',
  'wrong_category',
  'duplicate',
  'already_sold',
  'other',
] as const satisfies readonly ReportReason[];

/** Reasons offered when reporting a user (in display order). */
export const USER_REPORT_REASONS = [
  'scam',
  'harassment',
  'fake_profile',
  'offensive',
  'other',
] as const satisfies readonly ReportReason[];

/** Statuses of a report: open until a moderator upholds or dismisses it. */
export const REPORT_STATUSES = ['open', 'upheld', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/**
 * Longest optional report description (trimmed; an empty one is stored as none). Contact details
 * are allowed here: only moderators read it.
 */
export const MAX_REPORT_DESCRIPTION_LENGTH = 1000;
/** Reports one user may send per day (API rate limit). */
export const MAX_REPORTS_PER_DAY = 20;

/** Error codes of the report endpoint. Clients translate them. */
export const ReportErrorCode = {
  /** The listing or user does not exist (or cannot be reported). */
  NotFound: 'report.not_found',
  /** Users cannot report themselves or their own listings. */
  CannotReportSelf: 'report.cannot_report_self',
  /** The caller already has an open report on this listing or user. */
  AlreadyReported: 'report.already_reported',
} as const;
export type ReportErrorCode = (typeof ReportErrorCode)[keyof typeof ReportErrorCode];

function reasonFits(targetType: ReportTargetType, reason: ReportReason): boolean {
  const allowed: readonly ReportReason[] =
    targetType === 'listing' ? LISTING_REPORT_REASONS : USER_REPORT_REASONS;
  return allowed.includes(reason);
}

/**
 * POST /v1/reports: a listing report (`listingId`) or a user report (`userId`), exactly one, with
 * a reason that fits the target and optional details.
 */
export const createReportSchema = z
  .strictObject(
    {
      targetType: z.enum(REPORT_TARGET_TYPES, { error: ValidationMessage.EnumInvalid }),
      listingId: z.uuid({ error: ValidationMessage.Invalid }).optional(),
      userId: z.uuid({ error: ValidationMessage.Invalid }).optional(),
      reason: z.enum(REPORT_REASONS, { error: ValidationMessage.EnumInvalid }),
      description: z
        .string({ error: ValidationMessage.Invalid })
        .trim()
        .max(MAX_REPORT_DESCRIPTION_LENGTH, { error: ValidationMessage.ReportDescriptionTooLong })
        .optional(),
    },
    { error: ValidationMessage.Invalid },
  )
  .superRefine((value, context) => {
    const target = value.targetType === 'listing' ? value.listingId : value.userId;
    const other = value.targetType === 'listing' ? value.userId : value.listingId;
    if (target === undefined || other !== undefined) {
      context.addIssue({
        code: 'custom',
        path: [value.targetType === 'listing' ? 'listingId' : 'userId'],
        message: ValidationMessage.ReportTargetInvalid,
      });
    }
    if (!reasonFits(value.targetType, value.reason)) {
      context.addIssue({
        code: 'custom',
        path: ['reason'],
        message: ValidationMessage.ReportTargetInvalid,
      });
    }
  })
  .meta({ id: 'CreateReportRequest' });
export type CreateReportRequest = z.output<typeof createReportSchema>;
export type CreateReportInput = z.input<typeof createReportSchema>;

/** POST /v1/reports response. */
export const reportCreatedSchema = z.object({ id: z.uuid() }).meta({ id: 'ReportCreated' });
export type ReportCreated = z.output<typeof reportCreatedSchema>;
