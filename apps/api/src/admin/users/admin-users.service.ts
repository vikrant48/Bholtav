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
  ListingOutboxEvent,
  ModerationOutboxEvent,
  publicMediaUrl,
  type AuditLog,
} from '@bholtav/db';
import {
  ADMIN_AUDIT_ACTIONS,
  AdminErrorCode,
  type AdminUserDetail,
  type AdminUsersPage,
  type AdminUsersQuery,
  type AdminUserSummary,
  type AuditLogEntry,
  canSanctionUser,
  maskPhone,
  ModerationErrorCode,
  PAYOUT_ACCOUNT_STATUSES,
  type PayoutAccountStatus,
  type SellerModerationReason,
  UserProfileErrorCode,
  ValidationMessage,
} from '@bholtav/validation';
import type { AuthContext, RequestMeta } from '../../auth/auth.types.js';
import { SessionsRepository } from '../../auth/repositories/sessions.repository.js';
import { SessionRevocations } from '../../auth/session-revocations.js';
import { timeKeysetCursor } from '../../common/keyset.js';
import { createValidationException } from '../../common/validation-exception.js';
import { ENV, type Env } from '../../config/env.js';
import { ListingsService } from '../../listings/listings.service.js';
import { ModerationCasesRepository } from '../../moderation/moderation-cases.repository.js';
import { endListingReservation } from '../../offers/reservation-ending.js';
import { hasOpenOrders } from '../../orders/order-records.js';
import { RateLimiter } from '../../rate-limit/rate-limiter.service.js';
import { PublicProfileCache } from '../../users/public-profile.cache.js';
import { trustSummaryOf } from '../../users/trust.view.js';
import { ADMIN_WRITE_LIMIT, USER_RECENT_AUDIT_ENTRIES } from '../admin.constants.js';
import { type AdminUserRecord, AdminUsersRepository } from './admin-users.repository.js';

/**
 * The reason a banned seller's listings show (the seller can no longer sign in; the code is what
 * moderators see on the listing). There is no `moderation.banned` seller reason: `other` is the
 * closest existing code.
 */
const BAN_LISTING_REASON: SellerModerationReason = 'moderation.other';

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

export function toAuditLogEntry(row: AuditLog): AuditLogEntry {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    actorType: row.actorType,
    actorUserId: row.actorUserId,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    ip: row.ip,
    userAgent: row.userAgent,
    requestId: row.requestId,
    metadata: row.metadata,
  };
}

/**
 * User search, the user page, and bans (Step 20, user decisions). A ban is permanent (admins
 * only): every session ends, the user's live listings are removed (reservations cancelled by
 * `moderation`; the worker closes their negotiations on `listing.removed`), listings reserved FOR
 * them go back on sale, and their open user-report case is resolved `banned`. Refused while they
 * have an open order (`admin.user_has_open_orders`: resolve the orders first). Unbanning makes the
 * account active again; removed listings stay removed. Staff cannot be banned until demoted.
 */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly repository: AdminUsersRepository,
    private readonly cases: ModerationCasesRepository,
    private readonly sessions: SessionsRepository,
    private readonly revocations: SessionRevocations,
    private readonly listings: ListingsService,
    private readonly publicProfiles: PublicProfileCache,
    private readonly limiter: RateLimiter,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async search(query: AdminUsersQuery): Promise<AdminUsersPage> {
    let after = null;
    if (query.cursor !== undefined) {
      after = timeKeysetCursor.decode(query.cursor);
      if (after === null) {
        throw createValidationException([
          { message: ValidationMessage.CursorInvalid, path: ['cursor'] },
        ]);
      }
    }
    const rows = await this.repository.search(query, after, query.limit + 1);
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => this.summary(row)),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? timeKeysetCursor.encode({ t: last.createdAtExact, id: last.id })
          : null,
    };
  }

  async get(userId: string): Promise<AdminUserDetail> {
    const [record, user, counts, payout, audit, moderator] = await Promise.all([
      this.repository.record(userId),
      this.repository.findUser(this.repository.primary, userId),
      this.repository.counts(userId),
      this.repository.payoutStatus(userId),
      this.repository.recentAudit(userId, USER_RECENT_AUDIT_ENTRIES),
      this.cases.moderatorUsers([userId]),
    ]);
    if (record === undefined || user === undefined) {
      throw new NotFoundException(UserProfileErrorCode.NotFound);
    }
    const facts = moderator.get(userId);
    return {
      ...this.summary(record),
      phoneVerified: user.phoneVerifiedAt !== null,
      emailVerified: user.emailVerifiedAt !== null,
      suspendedAt: iso(user.suspendedAt),
      suspensionReason: user.suspensionReason,
      bannedAt: iso(user.bannedAt),
      banReason: user.banReason,
      trust:
        facts === undefined || user.status === 'deleted'
          ? null
          : trustSummaryOf(facts.trust, {
              phoneVerified: facts.phoneVerified,
              idVerified: facts.idVerified,
            }),
      payoutStatus: isPayoutStatus(payout) ? payout : null,
      counts,
      recentAudit: audit.map(toAuditLogEntry),
    };
  }

  async ban(admin: AuthContext, userId: string, reason: string, meta: RequestMeta): Promise<void> {
    if (userId === admin.userId) throw new ConflictException(ModerationErrorCode.ActionNotAllowed);
    await this.limiter.consume('admin:write', admin.userId, ADMIN_WRITE_LIMIT);
    const result = await this.repository.primary.transaction(async (tx) => {
      const user = await this.repository.lockUser(tx, userId);
      if (user === undefined || user.status === 'deleted') {
        throw new NotFoundException(UserProfileErrorCode.NotFound);
      }
      const rule = canSanctionUser(user);
      if (!rule.ok) throw new ForbiddenException(rule.code);
      if (user.status === 'banned') return null;
      if (await hasOpenOrders(tx, userId)) {
        throw new ConflictException(AdminErrorCode.UserHasOpenOrders);
      }
      const now = await this.cases.clock(tx);
      await this.repository.ban(tx, userId, reason, now);
      const families = await this.sessions.revokeTokens(tx, { userId }, 'account_suspended');
      await this.sessions.revokeDevices(tx, { userId });

      // Their live listings are removed (lock order: listing → reservation).
      const removed: string[] = [];
      for (const listing of await this.repository.lockLiveListings(tx, userId)) {
        if (listing.status === 'reserved') {
          await endListingReservation(tx, listing.id, {
            status: 'cancelled',
            cancelledBy: 'moderation',
          });
        }
        const updated = await this.cases.updateListing(tx, listing.id, {
          status: 'removed',
          rejectionReason: BAN_LISTING_REASON,
        });
        await enqueueListingEvent(tx, ListingOutboxEvent.Removed, updated, listing.status, {
          reason: BAN_LISTING_REASON,
        });
        removed.push(listing.id);
      }

      // Listings reserved FOR them go back on sale (backup buyers are told by the worker).
      const released: string[] = [];
      for (const listingId of await this.repository.listingsReservedFor(tx, userId)) {
        const listing = await this.repository.lockListing(tx, listingId);
        if (listing === undefined) continue;
        await endListingReservation(tx, listingId, {
          status: 'cancelled',
          cancelledBy: 'moderation',
        });
        if (listing.status === 'reserved') {
          const updated = await this.repository.setListingActive(tx, listingId);
          await enqueueListingEvent(tx, ListingOutboxEvent.Updated, updated, listing.status, {
            fields: ['status'],
            reason: 'reservation_cancelled',
          });
        }
        released.push(listingId);
      }

      const open = await this.cases.lockOpenCase(tx, { kind: 'user_reports', userId });
      if (open !== undefined) {
        await this.cases.resolveReportsOfCase(tx, open.id, 'upheld', now);
        await this.cases.resolveCase(tx, open.id, {
          resolution: 'banned',
          resolvedBy: admin.userId,
          note: null,
          at: now,
        });
        await enqueueModerationEvent(tx, ModerationOutboxEvent.CaseResolved, {
          caseId: open.id,
          kind: open.kind,
          resolution: 'banned',
          listingId: null,
          subjectUserId: userId,
          moderatorId: admin.userId,
        });
      }
      await enqueueModerationEvent(tx, ModerationOutboxEvent.UserBanned, {
        userId,
        adminId: admin.userId,
        removedListingIds: removed,
      });
      await this.cases.audit(tx, {
        actorUserId: admin.userId,
        action: ADMIN_AUDIT_ACTIONS.UserBanned,
        entityType: 'user',
        entityId: userId,
        meta,
        metadata: {
          reason,
          previousStatus: user.status,
          removedListingIds: removed,
          releasedListingIds: released,
          ...(open === undefined ? {} : { caseId: open.id }),
        },
      });
      return { families, listingIds: [...removed, ...released] };
    });
    if (result === null) return;
    await this.revocations.revoke(result.families);
    await this.listings.forgetCached(result.listingIds);
    await this.listings.forgetSellerListings(userId);
    await this.publicProfiles.invalidate(userId);
  }

  async unban(
    admin: AuthContext,
    userId: string,
    reason: string,
    meta: RequestMeta,
  ): Promise<void> {
    await this.limiter.consume('admin:write', admin.userId, ADMIN_WRITE_LIMIT);
    await this.repository.primary.transaction(async (tx) => {
      const user = await this.repository.lockUser(tx, userId);
      if (user === undefined || user.status === 'deleted') {
        throw new NotFoundException(UserProfileErrorCode.NotFound);
      }
      if (user.status !== 'banned') throw new ConflictException(AdminErrorCode.InvalidUserState);
      await this.repository.unban(tx, userId);
      await enqueueModerationEvent(tx, ModerationOutboxEvent.UserUnbanned, {
        userId,
        adminId: admin.userId,
      });
      await this.cases.audit(tx, {
        actorUserId: admin.userId,
        action: ADMIN_AUDIT_ACTIONS.UserUnbanned,
        entityType: 'user',
        entityId: userId,
        meta,
        metadata: { reason, bannedAt: iso(user.bannedAt) },
      });
    });
    await this.listings.forgetSellerListings(userId);
    await this.publicProfiles.invalidate(userId);
  }

  private summary(row: AdminUserRecord): AdminUserSummary {
    const deleted = row.status === 'deleted';
    const avatar = deleted ? null : row.avatar;
    return {
      id: row.id,
      displayName: deleted ? null : row.displayName,
      avatarUrl:
        avatar?.status === 'ready' && avatar.variants !== null
          ? publicMediaUrl(this.env.MEDIA_PUBLIC_BASE_URL, avatar.variants.thumb.key)
          : null,
      email: row.email,
      phoneMasked: row.phone === null ? null : maskPhone(row.phone),
      role: row.role,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      suspendedUntil: iso(row.suspendedUntil),
    };
  }
}

function isPayoutStatus(value: string | null): value is PayoutAccountStatus {
  return value !== null && (PAYOUT_ACCOUNT_STATUSES as readonly string[]).includes(value);
}
