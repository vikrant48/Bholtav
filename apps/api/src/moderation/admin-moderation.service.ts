import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  enqueueListingEvent,
  enqueueModerationEvent,
  type Listing,
  ListingOutboxEvent,
  type ModerationCaseRow,
  ModerationOutboxEvent,
  type Tx,
} from '@bholtav/db';
import {
  ADMIN_AUDIT_ACTIONS,
  AdminErrorCode,
  canSanctionUser,
  type CasesPage,
  type CasesQuery,
  MODERATION_ACTION_RESOLUTION,
  type ModerationAction,
  type ModerationCase,
  ModerationErrorCode,
  type ModeratorListing,
  type ModeratorUser,
  type ResolveCaseRequest,
  isValidSuspensionEnd,
  ReviewErrorCode,
  type SellerModerationReason,
  UserProfileErrorCode,
  ValidationMessage,
} from '@bholtav/validation';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { SessionsRepository } from '../auth/repositories/sessions.repository.js';
import { SessionRevocations } from '../auth/session-revocations.js';
import { type TimeKeyset, timeKeysetCursor } from '../common/keyset.js';
import { createValidationException } from '../common/validation-exception.js';
import { ENV, type Env } from '../config/env.js';
import { ListingsCache } from '../listings/listings.cache.js';
import { ListingsService } from '../listings/listings.service.js';
import { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';
import { endListingReservation } from '../offers/reservation-ending.js';
import { findOpenOrderOfListing } from '../orders/order-records.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { PublicProfileCache } from '../users/public-profile.cache.js';
import { ModerationCasesRepository } from './moderation-cases.repository.js';
import { MODERATOR_ACTION_LIMIT } from './moderation.constants.js';
import {
  toCaseSummaryOf,
  toModerationCase,
  toModeratorListing,
  toModeratorUser,
} from './moderation.view.js';
import { REPORTED_SELLER_REASON } from './reports.service.js';

const DAY_MS = 24 * 3600_000;

/** Listing statuses a moderator can remove (taken down for good). */
const REMOVABLE: readonly Listing['status'][] = [
  'pending_review',
  'active',
  'reserved',
  'rejected',
  'expired',
];
/** Listing statuses a moderator can reject (the seller may fix and resubmit). */
const REJECTABLE: readonly Listing['status'][] = ['pending_review', 'active'];

function decodeCursor(cursor: string | undefined): TimeKeyset | null {
  if (cursor === undefined) return null;
  const after = timeKeysetCursor.decode(cursor);
  if (after === null) {
    throw createValidationException([
      { message: ValidationMessage.CursorInvalid, path: ['cursor'] },
    ]);
  }
  return after;
}

const notAllowed = () => new ConflictException(ModerationErrorCode.ActionNotAllowed);

/** What a case resolution changed (for the work after the commit). */
interface ResolveEffects {
  readonly changedListingId: string | null;
}

/**
 * The moderator queue and moderator actions (Step 19; the admin UI comes in Step 20). Every route
 * needs `@Roles('moderator', 'admin')` and every action writes an audit log entry in its
 * transaction, plus an outbox event for the worker:
 *
 * - resolving a case (`moderation.case_resolved`; upheld reports lower the reported user's Trust
 *   Score in the worker): approve (pending_review → active), reject (→ rejected with the reason
 *   the seller sees), remove (→ removed; the reservation is cancelled by `moderation` here and the
 *   worker closes the open negotiations on `listing.archived`), dismiss (reports dismissed; a
 *   listing hidden only by reports goes back to active), uphold (reports upheld);
 * - suspending a user (sessions revoked at once, `user.suspended`: the worker re-indexes their
 *   listings, so search keeps only active sellers' listings) and unsuspending;
 * - hiding an abusive review (`review.hidden`: left out of profiles and the Trust Score).
 *
 * Lock order: listing → case → reports (as the report endpoint).
 */
@Injectable()
export class AdminModerationService {
  constructor(
    private readonly repository: ModerationCasesRepository,
    private readonly sessions: SessionsRepository,
    private readonly revocations: SessionRevocations,
    private readonly listingsCache: ListingsCache,
    private readonly listings: ListingsService,
    private readonly publicProfiles: PublicProfileCache,
    private readonly limiter: RateLimiter,
    @Inject(ENV) private readonly env: Env,
    private readonly settings: MarketplaceSettingsService,
  ) {}

  // ---- Queue -----------------------------------------------------------------------------------

  async listCases(query: CasesQuery): Promise<CasesPage> {
    const after = decodeCursor(query.cursor);
    const rows = await this.repository.pageCases(query.status, query.kind, after, query.limit + 1);
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map(toCaseSummaryOf),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? timeKeysetCursor.encode({ t: last.openedAtExact, id: last.row.id })
          : null,
    };
  }

  async getCase(caseId: string): Promise<ModerationCase> {
    const row = await this.repository.findCase(this.repository.primary, caseId);
    if (row === undefined) throw new NotFoundException(ModerationErrorCode.CaseNotFound);
    const listing =
      row.listingId === null ? undefined : await this.repository.findListing(row.listingId);
    const userIds = [listing?.sellerId, row.userId].filter(
      (id): id is string => id !== undefined && id !== null,
    );
    const [users, upheld, photos, reports, openReports] = await Promise.all([
      this.repository.moderatorUsers(userIds),
      this.repository.upheldReportCounts(userIds),
      listing === undefined ? Promise.resolve([]) : this.repository.listingPhotos(listing.id),
      this.repository.reportsOfCase(row.id),
      this.repository.openReportCount(this.repository.primary, row.id),
    ]);
    const userView = (id: string | null | undefined): ModeratorUser | null => {
      if (id === null || id === undefined) return null;
      const record = users.get(id);
      return record === undefined
        ? null
        : toModeratorUser(record, upheld.get(id) ?? 0, this.env.MEDIA_PUBLIC_BASE_URL);
    };
    const seller = userView(listing?.sellerId);
    const listingView: ModeratorListing | null =
      listing === undefined || seller === null
        ? null
        : toModeratorListing(listing, photos, seller, this.env.MEDIA_PUBLIC_BASE_URL);
    return toModerationCase(row, {
      openReports,
      listing: listingView,
      user: userView(row.userId),
      reports,
    });
  }

  // ---- Resolving -------------------------------------------------------------------------------

  async resolveCase(
    moderator: AuthContext,
    caseId: string,
    input: ResolveCaseRequest,
    meta: RequestMeta,
  ): Promise<ModerationCase> {
    await this.limiter.consume('moderator:action', moderator.userId, MODERATOR_ACTION_LIMIT);
    const found = await this.repository.findCase(this.repository.primary, caseId);
    if (found === undefined) throw new NotFoundException(ModerationErrorCode.CaseNotFound);

    const effects = await this.repository.primary.transaction(
      async (tx): Promise<ResolveEffects> => {
        // Lock order: listing → case.
        const listing =
          found.listingId === null
            ? undefined
            : await this.repository.lockListing(tx, found.listingId);
        const row = await this.repository.lockCase(tx, caseId);
        if (row === undefined) throw new NotFoundException(ModerationErrorCode.CaseNotFound);
        if (row.status !== 'open') throw new ConflictException(ModerationErrorCode.CaseResolved);
        const now = await this.repository.clock(tx);

        let changedListingId: string | null = null;
        let subjectUserId: string | null;
        if (row.kind === 'user_reports') {
          if (input.action !== 'dismiss' && input.action !== 'uphold') throw notAllowed();
          subjectUserId = row.userId;
        } else {
          if (listing === undefined) throw new NotFoundException(ModerationErrorCode.CaseNotFound);
          subjectUserId = listing.sellerId;
          const changed = await this.applyListingAction(tx, row, listing, input, now);
          changedListingId = changed ? listing.id : null;
        }

        const reportStatus = reportOutcomeOf(row, input.action);
        if (reportStatus !== null) {
          await this.repository.resolveReportsOfCase(tx, row.id, reportStatus, now);
        }
        const resolution = MODERATION_ACTION_RESOLUTION[input.action];
        await this.repository.resolveCase(tx, row.id, {
          resolution,
          resolvedBy: moderator.userId,
          note: input.note ?? null,
          at: now,
        });
        await enqueueModerationEvent(tx, ModerationOutboxEvent.CaseResolved, {
          caseId: row.id,
          kind: row.kind,
          resolution,
          listingId: row.listingId,
          subjectUserId,
          moderatorId: moderator.userId,
        });
        await this.repository.audit(tx, {
          actorUserId: moderator.userId,
          action: ADMIN_AUDIT_ACTIONS.CaseResolved,
          entityType: 'moderation_case',
          entityId: row.id,
          meta,
          metadata: {
            kind: row.kind,
            action: input.action,
            listingId: row.listingId,
            userId: subjectUserId,
            ...(input.sellerReason === undefined ? {} : { sellerReason: input.sellerReason }),
          },
        });
        return { changedListingId };
      },
    );

    if (effects.changedListingId !== null) {
      await this.listingsCache.invalidate(effects.changedListingId);
    }
    return this.getCase(caseId);
  }

  /** The listing change of an action on a listing case; true when the listing row changed. */
  private async applyListingAction(
    tx: Tx,
    row: ModerationCaseRow,
    listing: Listing,
    input: ResolveCaseRequest,
    now: Date,
  ): Promise<boolean> {
    switch (input.action) {
      case 'approve': {
        if (listing.status !== 'pending_review') return false;
        // A listing held only by reports stays hidden while an automatic-review case is open.
        if (row.kind === 'listing_reports' && (await this.heldByReview(tx, listing.id))) {
          return false;
        }
        await this.activate(tx, listing, now);
        return true;
      }
      case 'dismiss':
      case 'uphold': {
        if (row.kind === 'listing_review') throw notAllowed();
        if (
          input.action === 'dismiss' &&
          listing.status === 'pending_review' &&
          listing.rejectionReason === REPORTED_SELLER_REASON &&
          !(await this.heldByReview(tx, listing.id))
        ) {
          await this.activate(tx, listing, now);
          return true;
        }
        return false;
      }
      case 'reject': {
        const reason = requiredReason(input.sellerReason);
        if (!REJECTABLE.includes(listing.status)) throw notAllowed();
        const updated = await this.repository.updateListing(tx, listing.id, {
          status: 'rejected',
          rejectionReason: reason,
        });
        await enqueueListingEvent(tx, ListingOutboxEvent.Rejected, updated, listing.status, {
          reason,
          by: 'moderator',
        });
        return true;
      }
      case 'remove': {
        const reason = requiredReason(input.sellerReason);
        if (!REMOVABLE.includes(listing.status)) throw notAllowed();
        // Money may be held for an open order: a dispute (support ticket) has to end it first.
        if ((await findOpenOrderOfListing(tx, listing.id)) !== undefined) throw notAllowed();
        if (listing.status === 'reserved') {
          await endListingReservation(tx, listing.id, {
            status: 'cancelled',
            cancelledBy: 'moderation',
          });
        }
        const updated = await this.repository.updateListing(tx, listing.id, {
          status: 'removed',
          rejectionReason: reason,
        });
        // `listing.removed` reaches search (drop), the offers worker (open negotiations closed,
        // which reads the listing's current status `removed`) and the seller alert (`reason` is
        // the category-level code the seller sees). No chat notice: the Step 14 "removed" text
        // says the seller removed it.
        await enqueueListingEvent(tx, ListingOutboxEvent.Removed, updated, listing.status, {
          reason,
        });
        return true;
      }
    }
  }

  /** Whether an automatic-review case of the listing is still open. */
  private async heldByReview(tx: Tx, listingId: string): Promise<boolean> {
    return (
      (await this.repository.lockOpenCase(tx, { kind: 'listing_review', listingId })) !== undefined
    );
  }

  /**
   * pending_review → active. A first publication starts its active period (`listing.published`:
   * search + saved-search alerts); a listing that was live before keeps its period while it has
   * not ended (`listing.updated`: search adds it back).
   */
  private async activate(tx: Tx, listing: Listing, now: Date): Promise<void> {
    const first = listing.publishedAt === null;
    const keepExpiry =
      !first && listing.expiresAt !== null && listing.expiresAt.getTime() > now.getTime();
    const { listingActiveDays } = await this.settings.listingTimings(tx);
    const expiresAt =
      keepExpiry && listing.expiresAt !== null
        ? listing.expiresAt
        : new Date(now.getTime() + listingActiveDays * DAY_MS);
    const updated = await this.repository.updateListing(tx, listing.id, {
      status: 'active',
      rejectionReason: null,
      publishedAt: listing.publishedAt ?? now,
      expiresAt,
    });
    if (first) {
      await enqueueListingEvent(tx, ListingOutboxEvent.Published, updated, listing.status, {
        expiresAt: expiresAt.toISOString(),
      });
    } else {
      await enqueueListingEvent(tx, ListingOutboxEvent.Updated, updated, listing.status, {
        fields: ['status'],
        reason: 'moderation_approved',
      });
    }
  }

  // ---- Users -----------------------------------------------------------------------------------

  /**
   * Suspends an account: every session ends at once, their listings leave search (worker, on
   * `user.suspended`) and public pages, and their open user-report case is resolved `suspended`
   * (reports upheld). Step 20: a suspension is temporary, until `until` (at most
   * MAX_SUSPENSION_DAYS; the worker lifts it then) or until a moderator lifts it. Suspending a
   * suspended account changes its end and reason. Staff cannot be suspended until demoted
   * (`admin.staff_protected`); a banned account cannot be suspended.
   */
  async suspend(
    moderator: AuthContext,
    userId: string,
    input: { readonly reason: string; readonly until?: Date | null | undefined },
    meta: RequestMeta,
  ): Promise<void> {
    if (userId === moderator.userId) throw notAllowed();
    await this.limiter.consume('moderator:action', moderator.userId, MODERATOR_ACTION_LIMIT);
    const { reason } = input;
    const until = input.until ?? null;
    const revoked = await this.repository.primary.transaction(async (tx) => {
      const user = await this.repository.lockUser(tx, userId);
      if (user === undefined || user.status === 'deleted') {
        throw new NotFoundException(UserProfileErrorCode.NotFound);
      }
      const rule = canSanctionUser(user);
      if (!rule.ok) throw new ForbiddenException(rule.code);
      if (user.status === 'banned') throw new ConflictException(AdminErrorCode.InvalidUserState);
      const now = await this.repository.clock(tx);
      if (until !== null && !isValidSuspensionEnd(until, now)) {
        throw createValidationException([
          { message: ValidationMessage.SuspensionUntilInvalid, path: ['until'] },
        ]);
      }
      if (user.status === 'suspended') {
        // Already suspended: a new end or reason (sessions are already ended).
        await this.repository.updateSuspension(tx, userId, reason, until);
        await this.repository.audit(tx, {
          actorUserId: moderator.userId,
          action: ADMIN_AUDIT_ACTIONS.UserSuspended,
          entityType: 'user',
          entityId: userId,
          meta,
          metadata: { reason, until: until?.toISOString() ?? null, changed: true },
        });
        return [];
      }
      await this.repository.suspendUser(tx, userId, reason, now, until);
      const families = await this.sessions.revokeTokens(tx, { userId }, 'account_suspended');
      await this.sessions.revokeDevices(tx, { userId });

      const open = await this.repository.lockOpenCase(tx, { kind: 'user_reports', userId });
      if (open !== undefined) {
        await this.repository.resolveReportsOfCase(tx, open.id, 'upheld', now);
        await this.repository.resolveCase(tx, open.id, {
          resolution: 'suspended',
          resolvedBy: moderator.userId,
          note: null,
          at: now,
        });
        await enqueueModerationEvent(tx, ModerationOutboxEvent.CaseResolved, {
          caseId: open.id,
          kind: open.kind,
          resolution: 'suspended',
          listingId: null,
          subjectUserId: userId,
          moderatorId: moderator.userId,
        });
      }
      await enqueueModerationEvent(tx, ModerationOutboxEvent.UserSuspended, {
        userId,
        moderatorId: moderator.userId,
        until: until?.toISOString() ?? null,
      });
      await this.repository.audit(tx, {
        actorUserId: moderator.userId,
        action: ADMIN_AUDIT_ACTIONS.UserSuspended,
        entityType: 'user',
        entityId: userId,
        meta,
        metadata: {
          reason,
          until: until?.toISOString() ?? null,
          ...(open === undefined ? {} : { caseId: open.id }),
        },
      });
      return families;
    });
    await this.revocations.revoke(revoked);
    await this.listings.forgetSellerListings(userId);
    await this.publicProfiles.invalidate(userId);
  }

  /** Lifts a suspension (the user signs in again). Unsuspending an active account changes nothing. */
  async unsuspend(moderator: AuthContext, userId: string, meta: RequestMeta): Promise<void> {
    await this.limiter.consume('moderator:action', moderator.userId, MODERATOR_ACTION_LIMIT);
    const changed = await this.repository.primary.transaction(async (tx) => {
      const user = await this.repository.lockUser(tx, userId);
      if (user === undefined || user.status === 'deleted') {
        throw new NotFoundException(UserProfileErrorCode.NotFound);
      }
      if (user.status !== 'suspended') return false;
      await this.repository.unsuspendUser(tx, userId);
      await enqueueModerationEvent(tx, ModerationOutboxEvent.UserUnsuspended, {
        userId,
        moderatorId: moderator.userId,
      });
      await this.repository.audit(tx, {
        actorUserId: moderator.userId,
        action: ADMIN_AUDIT_ACTIONS.UserUnsuspended,
        entityType: 'user',
        entityId: userId,
        meta,
        metadata: {},
      });
      return true;
    });
    if (changed) {
      await this.listings.forgetSellerListings(userId);
      await this.publicProfiles.invalidate(userId);
    }
  }

  // ---- Reviews ---------------------------------------------------------------------------------

  /** Hides an abusive review for good (hiding a hidden review changes nothing). */
  async hideReview(
    moderator: AuthContext,
    reviewId: string,
    reason: string,
    meta: RequestMeta,
  ): Promise<void> {
    await this.limiter.consume('moderator:action', moderator.userId, MODERATOR_ACTION_LIMIT);
    const revieweeId = await this.repository.primary.transaction(async (tx) => {
      const review = await this.repository.lockReview(tx, reviewId);
      if (review === undefined) throw new NotFoundException(ReviewErrorCode.NotFound);
      if (review.hiddenAt !== null) return null;
      const now = await this.repository.clock(tx);
      await this.repository.hideReview(tx, reviewId, reason, now);
      await enqueueModerationEvent(tx, ModerationOutboxEvent.ReviewHidden, {
        reviewId,
        revieweeId: review.revieweeId,
        moderatorId: moderator.userId,
      });
      await this.repository.audit(tx, {
        actorUserId: moderator.userId,
        action: ADMIN_AUDIT_ACTIONS.ReviewHidden,
        entityType: 'review',
        entityId: reviewId,
        meta,
        metadata: { reason, revieweeId: review.revieweeId },
      });
      return review.revieweeId;
    });
    if (revieweeId !== null) await this.publicProfiles.invalidate(revieweeId);
  }
}

/** How the case's open reports end with this action (null: they stay as they are). */
function reportOutcomeOf(
  row: ModerationCaseRow,
  action: ModerationAction,
): 'upheld' | 'dismissed' | null {
  switch (action) {
    case 'approve':
      return row.kind === 'listing_reports' ? 'dismissed' : null;
    case 'dismiss':
      return 'dismissed';
    case 'reject':
    case 'remove':
    case 'uphold':
      return 'upheld';
  }
}

function requiredReason(reason: SellerModerationReason | undefined): SellerModerationReason {
  // resolveCaseSchema requires it for reject and remove; this only narrows the type.
  if (reason === undefined) {
    throw createValidationException([
      { message: ValidationMessage.ModerationSellerReasonRequired, path: ['sellerReason'] },
    ]);
  }
  return reason;
}
