import { Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { Tx } from '@bholtav/db';
import { AuthErrorCode, ListingErrorCode, type RecentlyViewedList } from '@bholtav/validation';
import { lockActiveUser } from '../common/active-user.js';
import { ENV, type Env } from '../config/env.js';
import { coverPhotosOf, isPublicListing, toSavedListing } from '../listings/saved-listing.view.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { RECENTLY_VIEWED_WRITE_LIMIT } from './recently-viewed.constants.js';
import { RecentlyViewedRepository } from './recently-viewed.repository.js';

/**
 * Recently viewed listings (Step 13), stored on the account: the same list on every device. The
 * newest RECENTLY_VIEWED_LIMIT views are kept, for RECENTLY_VIEWED_RETENTION_DAYS (the worker
 * deletes older ones). Only the caller's own rows are ever read or written.
 */
@Injectable()
export class RecentlyViewedService {
  constructor(
    private readonly repository: RecentlyViewedRepository,
    private readonly limiter: RateLimiter,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Records that the user opened a listing buyers can see (active, reserved or sold). Views of
   * the user's own listings are ignored.
   */
  async record(userId: string, listingId: string): Promise<void> {
    await this.limiter.consume('user:recently-viewed', userId, RECENTLY_VIEWED_WRITE_LIMIT);
    const listing = await this.repository.findListing(listingId);
    if (listing === undefined || !isPublicListing(listing)) {
      throw new NotFoundException(ListingErrorCode.NotFound);
    }
    if (listing.sellerId === userId) return;
    await this.repository.primary.transaction(async (tx) => {
      // Ordered against account deletion: a view is either stored first (and removed by the
      // deletion) or refused.
      if (!(await lockActiveUser(tx, userId, 'key share'))) {
        throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
      }
      await this.repository.record(tx, userId, listingId);
    });
  }

  /** The user's recently viewed listings that buyers can still open, newest first. */
  async list(userId: string): Promise<RecentlyViewedList> {
    const rows = (await this.repository.list(userId)).filter((row) => isPublicListing(row.listing));
    const covers = await coverPhotosOf(
      this.repository.replica,
      rows.map((row) => row.listing.id),
    );
    return {
      items: rows.flatMap((row) => {
        const listing = toSavedListing(
          row.listing,
          covers.get(row.listing.id),
          this.env.MEDIA_PUBLIC_BASE_URL,
        );
        // Only public listings are listed (an incomplete one cannot be public; skipped anyway).
        return listing.status === 'unavailable'
          ? []
          : [{ listing, viewedAt: row.viewedAt.toISOString() }];
      }),
    };
  }

  async clear(userId: string): Promise<void> {
    await this.limiter.consume('user:recently-viewed', userId, RECENTLY_VIEWED_WRITE_LIMIT);
    await this.repository.clear(userId);
  }

  /** Account deletion, in its transaction. */
  async deleteAllOf(tx: Tx, userId: string): Promise<void> {
    await this.repository.deleteAllOf(tx, userId);
  }
}
