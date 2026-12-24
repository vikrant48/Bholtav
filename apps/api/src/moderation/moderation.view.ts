import {
  type Listing,
  type Media,
  type ModerationCaseRow,
  publicMediaUrl,
  type ReportRow,
} from '@bholtav/db';
import type {
  ModerationCase,
  ModerationCaseSummary,
  ModeratorListing,
  ModeratorPhoto,
  ModeratorReport,
  ModeratorUser,
} from '@bholtav/validation';
import { trustSummaryOf } from '../users/trust.view.js';
import type { CaseSummaryRecord, ModeratorUserRecord } from './moderation-cases.repository.js';

/*
 * Moderator views (Step 19; the admin UI comes in Step 20), built field by field. Moderators see
 * the internal reasons, the image check results and the reports, but never the hidden minimum
 * price, the exact location, phone numbers or email addresses.
 */

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

export function toModeratorUser(
  record: ModeratorUserRecord,
  upheldReports: number,
  publicBaseUrl: string,
): ModeratorUser {
  const deleted = record.status === 'deleted';
  const avatar = deleted ? null : record.avatar;
  return {
    id: record.id,
    displayName: deleted ? null : record.displayName,
    avatarUrl:
      avatar?.status === 'ready' && avatar.variants !== null
        ? publicMediaUrl(publicBaseUrl, avatar.variants.thumb.key)
        : null,
    status: record.status,
    createdAt: record.createdAt.toISOString(),
    trust:
      record.trust === null
        ? null
        : trustSummaryOf(record.trust, {
            phoneVerified: record.phoneVerified,
            idVerified: record.idVerified,
          }),
    upheldReports,
  };
}

export function toModeratorPhoto(row: Media, publicBaseUrl: string): ModeratorPhoto {
  return {
    id: row.id,
    url:
      row.status === 'ready' && row.variants !== null
        ? publicMediaUrl(publicBaseUrl, row.variants.medium.key)
        : null,
    moderationStatus: row.moderationStatus,
    nsfwConfidence: row.nsfwConfidence,
    labels: (row.moderationLabels ?? []).map((label) => ({
      name: label.name,
      confidence: label.confidence,
    })),
  };
}

export function toModeratorListing(
  listing: Listing,
  photos: readonly Media[],
  seller: ModeratorUser,
  publicBaseUrl: string,
): ModeratorListing {
  return {
    id: listing.id,
    status: listing.status,
    categoryId: listing.categoryId,
    title: listing.title,
    description: listing.description,
    details: listing.details,
    pricePaise: listing.pricePaise,
    locality: listing.locality,
    photos: photos.map((row) => toModeratorPhoto(row, publicBaseUrl)),
    rejectionReason: listing.rejectionReason,
    submittedAt: iso(listing.submittedAt),
    publishedAt: iso(listing.publishedAt),
    seller,
  };
}

export function toModeratorReport(row: ReportRow): ModeratorReport {
  return {
    id: row.id,
    reporterId: row.reporterId,
    reason: row.reason,
    description: row.description,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toCaseSummary(row: ModerationCaseRow, openReports: number): ModerationCaseSummary {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    listingId: row.listingId,
    userId: row.userId,
    reasons: row.reasons.map((reason) =>
      reason.detail === undefined
        ? { code: reason.code }
        : { code: reason.code, detail: reason.detail },
    ),
    openReports,
    openedAt: row.openedAt.toISOString(),
    resolvedAt: iso(row.resolvedAt),
    resolution: row.resolution,
  };
}

export function toCaseSummaryOf(record: CaseSummaryRecord): ModerationCaseSummary {
  return toCaseSummary(record.row, record.openReports);
}

export function toModerationCase(
  row: ModerationCaseRow,
  parts: {
    readonly openReports: number;
    readonly listing: ModeratorListing | null;
    readonly user: ModeratorUser | null;
    readonly reports: readonly ReportRow[];
  },
): ModerationCase {
  return {
    ...toCaseSummary(row, parts.openReports),
    listing: parts.listing,
    user: parts.user,
    reports: parts.reports.map(toModeratorReport),
    resolvedBy: row.resolvedBy,
    note: row.note,
  };
}
