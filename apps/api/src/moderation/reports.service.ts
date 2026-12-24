import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  enqueueListingEvent,
  enqueueModerationEvent,
  ListingOutboxEvent,
  ModerationOutboxEvent,
  type Tx,
} from '@bholtav/db';
import {
  AuthErrorCode,
  type CreateReportRequest,
  type ReportCreated,
  ReportErrorCode,
} from '@bholtav/validation';
import { lockActiveUser } from '../common/active-user.js';
import { ListingsCache } from '../listings/listings.cache.js';
import { postgresErrorOf } from '../offers/offers.errors.js';
import { findOpenOrderOfListing } from '../orders/order-records.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { type CaseTarget, ModerationCasesRepository } from './moderation-cases.repository.js';
import { REPORT_CREATE_LIMIT } from './moderation.constants.js';
import { ModerationSettingsService } from './moderation-settings.service.js';

/** The seller-facing reason of a listing hidden by reports. */
export const REPORTED_SELLER_REASON = 'moderation.reported';

/** Listing statuses that can no longer be reported (never published, or deleted by the seller). */
const UNREPORTABLE_LISTING_STATUSES: readonly string[] = ['draft', 'archived'];

interface ReportOutcome {
  readonly reportId: string;
  /** The listing that was hidden by this report (its cached public page must go). */
  readonly hiddenListingId: string | null;
}

/**
 * Reports (brief §2 "report/block users", Step 19). A report opens (or joins) the moderation case
 * of its target: `listing_reports` for a listing, `user_reports` for a user.
 *
 * Listing reports run with the listing locked (`SELECT … FOR UPDATE`, the same first lock as the
 * offers service). When `report_auto_hide_threshold` different accounts have open reports on the
 * same ACTIVE listing, it goes back to `pending_review` in the same transaction (hidden from
 * buyers; `listing.updated` drops it from search) until a moderator decides. A reserved listing, or
 * one with an open order, is only queued: never hidden mid-deal (user decision 4).
 *
 * The reporter is never told what happened, and the reported user never learns who reported them.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly repository: ModerationCasesRepository,
    private readonly settings: ModerationSettingsService,
    private readonly listingsCache: ListingsCache,
    private readonly limiter: RateLimiter,
  ) {}

  async create(userId: string, input: CreateReportRequest): Promise<ReportCreated> {
    await this.limiter.consume('user:report-create', userId, REPORT_CREATE_LIMIT);
    let outcome: ReportOutcome;
    try {
      outcome = await this.repository.primary.transaction(async (tx) => {
        if (!(await lockActiveUser(tx, userId, 'key share'))) {
          throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
        }
        return input.targetType === 'listing'
          ? this.reportListing(tx, userId, input)
          : this.reportUser(tx, userId, input);
      });
    } catch (error) {
      const postgres = postgresErrorOf(error);
      if (
        postgres?.constraint === 'reports_open_listing_key' ||
        postgres?.constraint === 'reports_open_user_key'
      ) {
        throw new ConflictException(ReportErrorCode.AlreadyReported);
      }
      throw error;
    }
    if (outcome.hiddenListingId !== null) {
      await this.listingsCache.invalidate(outcome.hiddenListingId);
    }
    return { id: outcome.reportId };
  }

  private async reportListing(
    tx: Tx,
    userId: string,
    input: CreateReportRequest,
  ): Promise<ReportOutcome> {
    const listingId = input.listingId?.toLowerCase();
    if (listingId === undefined) throw new NotFoundException(ReportErrorCode.NotFound);
    const listing = await this.repository.lockListing(tx, listingId);
    if (listing === undefined || UNREPORTABLE_LISTING_STATUSES.includes(listing.status)) {
      throw new NotFoundException(ReportErrorCode.NotFound);
    }
    if (listing.sellerId === userId) {
      throw new BadRequestException(ReportErrorCode.CannotReportSelf);
    }
    if (await this.repository.hasOpenReport(tx, userId, { listingId })) {
      throw new ConflictException(ReportErrorCode.AlreadyReported);
    }

    const target: CaseTarget = { kind: 'listing_reports', listingId };
    const opened = await this.repository.openCase(tx, target, { code: 'reported' });
    const report = await this.repository.insertReport(tx, {
      reporterId: userId,
      targetType: 'listing',
      listingId,
      reportedUserId: listing.sellerId,
      reason: input.reason,
      description: emptyToNull(input.description),
      caseId: opened.row.id,
    });
    await enqueueModerationEvent(tx, ModerationOutboxEvent.ReportCreated, {
      reportId: report.id,
      targetType: 'listing',
      listingId,
      reportedUserId: listing.sellerId,
      caseId: opened.row.id,
    });

    let hidden = false;
    if (listing.status === 'active') {
      const settings = await this.settings.inTransaction(tx);
      const reporters = await this.repository.distinctOpenReporters(tx, listingId);
      hidden =
        reporters >= settings.reportAutoHideThreshold &&
        !(await this.repository.hasActiveReservation(tx, listingId)) &&
        (await findOpenOrderOfListing(tx, listingId)) === undefined;
      if (hidden) {
        const updated = await this.repository.updateListing(tx, listingId, {
          status: 'pending_review',
          rejectionReason: REPORTED_SELLER_REASON,
        });
        // Search drops it (only active listings are indexed); the worker does not re-moderate a
        // status-only change.
        await enqueueListingEvent(tx, ListingOutboxEvent.Updated, updated, listing.status, {
          fields: ['status'],
          reason: 'reported',
        });
      }
    }
    if (opened.created || hidden) {
      await enqueueModerationEvent(tx, ModerationOutboxEvent.CaseOpened, {
        caseId: opened.row.id,
        kind: 'listing_reports',
        listingId,
        userId: null,
      });
    }
    return { reportId: report.id, hiddenListingId: hidden ? listingId : null };
  }

  private async reportUser(
    tx: Tx,
    userId: string,
    input: CreateReportRequest,
  ): Promise<ReportOutcome> {
    const reportedId = input.userId?.toLowerCase();
    if (reportedId === undefined) throw new NotFoundException(ReportErrorCode.NotFound);
    if (reportedId === userId) throw new BadRequestException(ReportErrorCode.CannotReportSelf);
    const status = await this.repository.userStatus(tx, reportedId);
    if (status === undefined || status === 'deleted') {
      throw new NotFoundException(ReportErrorCode.NotFound);
    }
    if (await this.repository.hasOpenReport(tx, userId, { userId: reportedId })) {
      throw new ConflictException(ReportErrorCode.AlreadyReported);
    }
    const opened = await this.repository.openCase(
      tx,
      { kind: 'user_reports', userId: reportedId },
      { code: 'user_reported' },
    );
    const report = await this.repository.insertReport(tx, {
      reporterId: userId,
      targetType: 'user',
      listingId: null,
      reportedUserId: reportedId,
      reason: input.reason,
      description: emptyToNull(input.description),
      caseId: opened.row.id,
    });
    await enqueueModerationEvent(tx, ModerationOutboxEvent.ReportCreated, {
      reportId: report.id,
      targetType: 'user',
      listingId: null,
      reportedUserId: reportedId,
      caseId: opened.row.id,
    });
    if (opened.created) {
      await enqueueModerationEvent(tx, ModerationOutboxEvent.CaseOpened, {
        caseId: opened.row.id,
        kind: 'user_reports',
        listingId: null,
        userId: reportedId,
      });
    }
    return { reportId: report.id, hiddenListingId: null };
  }
}

function emptyToNull(value: string | undefined): string | null {
  return value === undefined || value.length === 0 ? null : value;
}
