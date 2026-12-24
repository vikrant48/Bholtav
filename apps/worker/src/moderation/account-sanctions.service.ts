import { Injectable, Logger } from '@nestjs/common';
import {
  enqueueListingEvent,
  enqueueModerationEvent,
  ListingOutboxEvent,
  ModerationOutboxEvent,
} from '@bholtav/db';
import { ADMIN_AUDIT_ACTIONS, type SellerModerationReason } from '@bholtav/validation';
import { ListingCache } from '../listings/listing-cache.js';
import { AccountSanctionsRepository } from './account-sanctions.repository.js';

/** Suspensions lifted per transaction by the sweep (the next batch continues in the same run). */
export const SUSPENSION_LIFT_BATCH = 100;
/** Listings of a banned seller removed per transaction. */
export const BAN_LISTING_BATCH = 100;
/**
 * The reason a banned seller's removed listings carry (category level, what the seller sees). The
 * seller codes have no ban-specific value; "other" is the closest (user decision: "the closest
 * existing code").
 */
export const BAN_LISTING_REASON: SellerModerationReason = 'moderation.other';

/** What one `user.banned` event did. */
export interface BanEventResult {
  /** The account is no longer banned (unbanned meanwhile) or gone: nothing was done. */
  readonly stale: boolean;
  readonly removed: number;
  /** Listings left live because an order is open on them (support resolves it first). */
  readonly keptWithOpenOrder: number;
}

/**
 * Suspensions and bans in the worker (Step 20):
 *
 * - `liftDueSuspensions` (every 5 minutes): a suspension with an end date (`suspended_until`)
 *   whose end has passed is lifted, as a moderator's unsuspend would: account active, a `system`
 *   audit entry (`admin.user_unsuspended`, `automatic: true`) and `user.unsuspended` (moderator
 *   null) in the same transaction, so search re-adds the user's listings and the Trust Score is
 *   recomputed. Idempotent: lifted accounts are no longer due; rows a moderator holds are skipped
 *   until the next run.
 * - `handleBan` (`user.banned`): the API's ban removes the user's live listings in its own
 *   transaction; this is the safety net that removes any still live (pending review, active,
 *   reserved), each with `listing.removed`, so the existing Step 19 handling closes the open
 *   negotiations, cancels the reservation by `moderation`, drops the listing from search and
 *   alerts the seller. Listings with an open order are left alone (an admin resolves the order
 *   first; the API refuses a ban while one is open). Safe to run twice; does nothing once the
 *   account was unbanned.
 */
@Injectable()
export class AccountSanctionsService {
  private readonly logger = new Logger('AccountSanctions');

  constructor(
    private readonly repository: AccountSanctionsRepository,
    private readonly cache: ListingCache,
  ) {}

  /** Lifts every suspension whose end has passed. Returns how many were lifted. */
  async liftDueSuspensions(): Promise<number> {
    let lifted = 0;
    for (;;) {
      const users = await this.repository.primary.transaction(async (tx) => {
        const due = await this.repository.lockDueSuspensions(tx, SUSPENSION_LIFT_BATCH);
        for (const user of due) {
          await this.repository.liftSuspension(tx, user.id);
          await enqueueModerationEvent(tx, ModerationOutboxEvent.UserUnsuspended, {
            userId: user.id,
            moderatorId: null,
          });
          await this.repository.audit(tx, {
            action: ADMIN_AUDIT_ACTIONS.UserUnsuspended,
            entityType: 'user',
            entityId: user.id,
            metadata: { automatic: true, suspendedUntil: user.suspendedUntil.toISOString() },
          });
        }
        return due.map((user) => user.id);
      });
      // After the commit: the API's cached listing pages show the seller as active again sooner.
      await this.cache.invalidate(await this.repository.publicListingIds(users));
      lifted += users.length;
      if (users.length < SUSPENSION_LIFT_BATCH) break;
    }
    if (lifted > 0) this.logger.log(`Lifted ${String(lifted)} suspensions that had ended`);
    return lifted;
  }

  /** Removes the still-live listings of a banned user (`user.banned`). */
  async handleBan(userId: string): Promise<BanEventResult> {
    let removed = 0;
    let keptWithOpenOrder = 0;
    let afterId: string | null = null;
    for (;;) {
      const batch = await this.repository.primary.transaction(async (tx) => {
        const status = await this.repository.shareLockUserStatus(tx, userId);
        if (status !== 'banned') return null;
        const live = await this.repository.lockLiveListingsOfSeller(
          tx,
          userId,
          afterId,
          BAN_LISTING_BATCH,
        );
        const removedIds: string[] = [];
        let kept = 0;
        for (const listing of live) {
          if (await this.repository.hasOpenOrder(tx, listing.id)) {
            kept += 1;
            continue;
          }
          const updated = await this.repository.removeListing(tx, listing.id, BAN_LISTING_REASON);
          // Search drop, negotiations closed + reservation cancelled by `moderation` (the offers
          // worker reads the current status `removed`), and the seller alert.
          await enqueueListingEvent(tx, ListingOutboxEvent.Removed, updated, listing.status, {
            reason: BAN_LISTING_REASON,
            by: 'system',
          });
          removedIds.push(listing.id);
        }
        return { removedIds, kept, scanned: live.length, lastId: live.at(-1)?.id ?? null };
      });
      if (batch === null) {
        return { stale: removed === 0 && keptWithOpenOrder === 0, removed, keptWithOpenOrder };
      }
      await this.cache.invalidate(batch.removedIds);
      removed += batch.removedIds.length;
      keptWithOpenOrder += batch.kept;
      if (batch.scanned < BAN_LISTING_BATCH || batch.lastId === null) break;
      afterId = batch.lastId;
    }
    if (keptWithOpenOrder > 0) {
      this.logger.warn(
        `Banned user ${userId}: ${String(keptWithOpenOrder)} listings kept because an order is open`,
      );
    }
    return { stale: false, removed, keptWithOpenOrder };
  }
}
