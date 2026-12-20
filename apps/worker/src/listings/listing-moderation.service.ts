import { Inject, Injectable, Logger } from '@nestjs/common';
import { enqueueListingEvent, ListingOutboxEvent } from '@bholtav/db';
import { ENV, type Env } from '../config/env.js';
import { ListingCache } from './listing-cache.js';
import { type ListingRejectionReason, reviewListing } from './listing-review.js';
import { ListingsRepository } from './listings.repository.js';

export type ModerationOutcome =
  | { readonly outcome: 'approved'; readonly expiresAt: Date }
  | { readonly outcome: 'rejected'; readonly reason: ListingRejectionReason }
  /** Not waiting for review any more (handled before, withdrawn or deleted): nothing to do. */
  | { readonly outcome: 'skipped' };

const DAY_MS = 24 * 3600_000;
/** A listing still waiting this long has lost its moderation job; the sweep reviews it. */
export const STUCK_REVIEW_AFTER_MS = 15 * 60_000;
/** Listings the sweep reviews per run (the next run continues). */
const STUCK_REVIEW_BATCH = 100;

/** Automatic moderation of submitted listings: `pending_review` → `active` or `rejected`. */
@Injectable()
export class ListingModerationService {
  private readonly logger = new Logger('ListingModeration');

  constructor(
    private readonly listings: ListingsRepository,
    private readonly cache: ListingCache,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Reviews listings whose moderation job was lost or gave up (e.g. a long Redis or database
   * outage), so no listing waits for review forever. Returns how many were reviewed.
   */
  async reviewStuck(now = new Date()): Promise<number> {
    const ids = await this.listings.stuckInReview(
      new Date(now.getTime() - STUCK_REVIEW_AFTER_MS),
      STUCK_REVIEW_BATCH,
    );
    let reviewed = 0;
    for (const id of ids) {
      if ((await this.moderate(id, now)).outcome !== 'skipped') reviewed += 1;
    }
    if (reviewed > 0) this.logger.warn(`Reviewed ${String(reviewed)} listings stuck in review`);
    return reviewed;
  }

  /** Idempotent: a listing that is no longer pending review is left alone. */
  async moderate(listingId: string, now = new Date()): Promise<ModerationOutcome> {
    const outcome = await this.listings.primary.transaction(
      async (tx): Promise<ModerationOutcome> => {
        const subject = await this.listings.lockForReview(tx, listingId);
        if (subject?.listing.status !== 'pending_review') return { outcome: 'skipped' };
        const current = subject.listing;

        const reason = reviewListing(subject, now);
        if (reason !== null) {
          const listing = await this.listings.update(tx, listingId, {
            status: 'rejected',
            rejectionReason: reason,
          });
          await enqueueListingEvent(tx, ListingOutboxEvent.Rejected, listing, current.status, {
            reason,
          });
          return { outcome: 'rejected', reason };
        }

        const expiresAt = new Date(now.getTime() + this.env.LISTING_ACTIVE_DAYS * DAY_MS);
        const listing = await this.listings.update(tx, listingId, {
          status: 'active',
          rejectionReason: null,
          publishedAt: current.publishedAt ?? now,
          expiresAt,
        });
        await enqueueListingEvent(tx, ListingOutboxEvent.Published, listing, current.status, {
          expiresAt: expiresAt.toISOString(),
        });
        return { outcome: 'approved', expiresAt };
      },
    );
    if (outcome.outcome !== 'skipped') {
      await this.cache.invalidate([listingId]);
      this.logger.log(
        `Listing ${listingId} ${outcome.outcome}` +
          (outcome.outcome === 'rejected' ? ` (${outcome.reason})` : ''),
      );
    }
    return outcome;
  }
}
