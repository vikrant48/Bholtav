import { Inject, Injectable, Logger } from '@nestjs/common';
import { publicListingCacheKey } from '@bholtav/db';
import { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';

/** Drops the API's cached public listing views after the worker changed listings. */
@Injectable()
export class ListingCache {
  private readonly logger = new Logger('ListingCache');

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Never throws: the cache entries expire on their own within a minute. */
  async invalidate(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    try {
      await this.redis.del(...ids.map((id) => publicListingCacheKey(id)));
    } catch (error) {
      this.logger.warn(
        `Could not drop cached listings: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
