import { Inject, Injectable, Logger } from '@nestjs/common';
import { LISTING_VIEWS_PENDING_KEY, listingViewerKey, publicListingCacheKey } from '@bholtav/db';
import { type PublicListing, publicListingSchema } from '@bholtav/validation';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';
import { PUBLIC_LISTING_CACHE_TTL_SECONDS, VIEW_DEDUPE_SECONDS } from './listings.constants.js';

// Counts a view once per viewer per window: mark the viewer, and only if that is new add one to the
// listing's pending views (written to the database by the worker).
const COUNT_VIEW_SCRIPT = `
if redis.call('SET', KEYS[1], '1', 'NX', 'EX', ARGV[1]) then
  redis.call('HINCRBY', KEYS[2], ARGV[2], 1)
  return 1
end
return 0
`;

/**
 * Redis side of the public listing page: the cached view (shared by every API instance) and view
 * counting. Redis problems are logged and never fail the request: the page is then read from the
 * database, and the view is not counted.
 */
@Injectable()
export class ListingsCache {
  private readonly logger = new Logger(ListingsCache.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async get(id: string): Promise<PublicListing | undefined> {
    let raw: string | null;
    try {
      raw = await this.redis.get(publicListingCacheKey(id));
    } catch (error) {
      this.logger.warn(`Listing cache read failed: ${(error as Error).message}`);
      return undefined;
    }
    if (raw === null) return undefined;
    try {
      const parsed = publicListingSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    } catch {
      // Not JSON: a miss.
    }
    return undefined;
  }

  async set(listing: PublicListing): Promise<void> {
    try {
      await this.redis.set(
        publicListingCacheKey(listing.id),
        JSON.stringify(listing),
        'EX',
        PUBLIC_LISTING_CACHE_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn(`Listing cache write failed: ${(error as Error).message}`);
    }
  }

  /** Call after every change to a listing (after the transaction commits). */
  async invalidate(id: string): Promise<void> {
    try {
      await this.redis.del(publicListingCacheKey(id));
    } catch (error) {
      // The entry expires within PUBLIC_LISTING_CACHE_TTL_SECONDS anyway.
      this.logger.warn(`Listing cache invalidation failed: ${(error as Error).message}`);
    }
  }

  /** Counts a view by `viewerHash` (once per VIEW_DEDUPE_SECONDS). */
  async countView(id: string, viewerHash: string): Promise<void> {
    try {
      await this.redis.eval(
        COUNT_VIEW_SCRIPT,
        2,
        listingViewerKey(id, viewerHash),
        LISTING_VIEWS_PENDING_KEY,
        String(VIEW_DEDUPE_SECONDS),
        id,
      );
    } catch (error) {
      this.logger.warn(`Listing view not counted: ${(error as Error).message}`);
    }
  }
}
